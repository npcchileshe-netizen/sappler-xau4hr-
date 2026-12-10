import type {
  BackgroundDeliveryCapability,
  NotificationChannelStatus,
  NotificationChannelTestResult,
  NotificationDiagnosticsSnapshot,
  NotificationEventAudioType,
  NotificationPermissionStatus,
} from '../engine/intelligence/types';

export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

const AUDIO_MUTE_STORAGE_KEY = 'sapphier_notification_audio_muted_v1';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlockedByGesture = false;
let audioMutedState = loadInitialAudioMuted();
let lastSuccessAtUtc: string | null = null;
let lastSuccessSummary: string | null = null;
let lastFailureAtUtc: string | null = null;
let lastFailureReason: string | null = null;

const latestChannelResults: Record<
  'DESKTOP' | 'IN_APP' | 'AUDIO' | 'HAPTIC',
  NotificationChannelTestResult
> = {
  DESKTOP: {
    channel: 'DESKTOP',
    label: 'Browser Desktop Notification',
    status: 'UNTESTED',
    detail: 'Run TEST NOTIFICATION to verify live desktop delivery.',
    testedAtUtc: null,
  },
  IN_APP: {
    channel: 'IN_APP',
    label: 'In-App Banner & Toast',
    status: 'UNTESTED',
    detail: 'Run TEST NOTIFICATION to verify in-app toast delivery.',
    testedAtUtc: null,
  },
  AUDIO: {
    channel: 'AUDIO',
    label: 'Web Audio Chime',
    status: 'UNTESTED',
    detail: 'Click ACTIVATE AUDIO or TEST NOTIFICATION to unlock & verify audio output.',
    testedAtUtc: null,
  },
  HAPTIC: {
    channel: 'HAPTIC',
    label: 'Haptic Vibration',
    status: 'UNTESTED',
    detail: 'Run TEST NOTIFICATION to check device vibration API support.',
    testedAtUtc: null,
  },
};

function loadInitialAudioMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(AUDIO_MUTE_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function nowUtcLabel(): string {
  return `${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function detectEmbeddedIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    // Cross-origin access to window.top throws SecurityError => embedded iframe
    return true;
  }
}

function detectHapticHardwareSupport(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (!('vibrate' in navigator) || typeof navigator.vibrate !== 'function') return false;
  // Many desktop browsers expose navigator.vibrate as a no-op or only on mobile/touch devices
  const hasTouch =
    typeof window !== 'undefined' &&
    ('ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0);
  const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
    navigator.userAgent ?? ''
  );
  // Desktop Chrome returns true from vibrate() even without a vibration motor; be strictly honest
  return hasTouch || mobileUa;
}

export function getNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function getNormalizedPermissionStatus(): NotificationPermissionStatus {
  const raw = getNotificationPermission();
  if (raw === 'granted') return 'GRANTED';
  if (raw === 'denied') return 'DENIED';
  if (raw === 'default') return 'DEFAULT';
  return 'UNSUPPORTED';
}

export function isAudioMuted(): boolean {
  return audioMutedState;
}

export function setAudioMuted(muted: boolean): NotificationDiagnosticsSnapshot {
  audioMutedState = muted;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUDIO_MUTE_STORAGE_KEY, String(muted));
    } catch {
      // Ignore storage quota errors
    }
  }
  latestChannelResults.AUDIO = {
    channel: 'AUDIO',
    label: 'Web Audio Chime',
    status: muted ? 'BLOCKED' : audioUnlockedByGesture ? 'WORKING' : 'UNTESTED',
    detail: muted
      ? 'Muted by user toggle — in-app visual banner fallback active.'
      : audioUnlockedByGesture
        ? 'Audio unlocked and unmuted.'
        : 'Click ACTIVATE AUDIO to unlock audio playback via user interaction.',
    testedAtUtc: nowUtcLabel(),
  };
  return inspectNotificationEnvironment();
}

export function buildBackgroundCapabilities(
  permission: NotificationPermissionStatus,
  isSecureContext: boolean
): ReadonlyArray<BackgroundDeliveryCapability> {
  const desktopReady = permission === 'GRANTED' && isSecureContext;
  return Object.freeze([
    Object.freeze({
      scenario: 'APP_OPEN',
      label: 'While App Is Open',
      status: 'SUPPORTED',
      detail:
        'In-app banners, Alert History logging, and unlocked Web Audio chimes work reliably while this tab is open.',
    }),
    Object.freeze({
      scenario: 'ANOTHER_TAB',
      label: 'While In Another Browser Tab',
      status: desktopReady ? 'SUPPORTED' : 'CONDITIONAL',
      detail: desktopReady
        ? 'Browser Desktop Notifications deliver while another tab is active (browser timer throttling may slightly delay polling).'
        : 'Requires browser notification permission GRANTED in a secure context; currently falls back to in-app alert queue until tab returns.',
    }),
    Object.freeze({
      scenario: 'WINDOW_MINIMIZED',
      label: 'While Browser Window Minimized',
      status: desktopReady ? 'CONDITIONAL' : 'CONDITIONAL',
      detail: desktopReady
        ? 'Desktop Notifications can fire while minimized if OS Do-Not-Disturb is off and the browser keeps background JS timers active.'
        : 'Desktop Notifications are currently not GRANTED; alerts queue in Alert History while minimized.',
    }),
    Object.freeze({
      scenario: 'BROWSER_CLOSED',
      label: 'After Browser Or App Is Closed',
      status: 'NOT_IMPLEMENTED',
      detail:
        'NOT IMPLEMENTED: Closed-browser delivery requires a registered Web Push Service Worker, VAPID keys, and a server-side push subscription backend.',
    }),
  ]);
}

export function inspectNotificationEnvironment(): NotificationDiagnosticsSnapshot {
  const permission = getNormalizedPermissionStatus();
  const notificationApiSupported = typeof window !== 'undefined' && 'Notification' in window;
  const isSecureContext = typeof window !== 'undefined' ? window.isSecureContext === true : false;
  const isEmbeddedIframe = detectEmbeddedIframe();
  const audioApiSupported = getAudioContextCtor() !== null;
  const hapticSupported = detectHapticHardwareSupport();

  const audioUnlocked =
    audioUnlockedByGesture && sharedAudioCtx !== null && sharedAudioCtx.state === 'running';

  // Keep desktop channel truthful to live permission state if untested or permission changed
  const desktopChannel: NotificationChannelTestResult =
    !notificationApiSupported
      ? {
          channel: 'DESKTOP',
          label: 'Browser Desktop Notification',
          status: 'UNSUPPORTED',
          detail: 'This browser does not expose the Web Notification API.',
          testedAtUtc: latestChannelResults.DESKTOP.testedAtUtc,
        }
      : !isSecureContext
        ? {
            channel: 'DESKTOP',
            label: 'Browser Desktop Notification',
            status: 'BLOCKED',
            detail: 'Requires a secure HTTPS or localhost browser context.',
            testedAtUtc: latestChannelResults.DESKTOP.testedAtUtc,
          }
        : permission === 'DENIED'
          ? {
              channel: 'DESKTOP',
              label: 'Browser Desktop Notification',
              status: 'BLOCKED',
              detail: isEmbeddedIframe
                ? 'Permission is DENIED or blocked by embedded preview iframe policy. Open in top-level browser tab and allow notifications in Site Settings.'
                : 'Permission is DENIED in browser Site Settings. Unblock notifications for this site and reload.',
              testedAtUtc: latestChannelResults.DESKTOP.testedAtUtc,
            }
          : permission === 'DEFAULT'
            ? {
                channel: 'DESKTOP',
                label: 'Browser Desktop Notification',
                status: 'BLOCKED',
                detail: 'Permission is DEFAULT (not yet requested). Click ENABLE NOTIFICATIONS to grant access.',
                testedAtUtc: latestChannelResults.DESKTOP.testedAtUtc,
              }
            : latestChannelResults.DESKTOP;

  const audioChannel: NotificationChannelTestResult = !audioApiSupported
    ? {
        channel: 'AUDIO',
        label: 'Web Audio Chime',
        status: 'UNSUPPORTED',
        detail: 'Web Audio API is unavailable in this browser; in-app visual fallback active.',
        testedAtUtc: latestChannelResults.AUDIO.testedAtUtc,
      }
    : audioMutedState
      ? {
          channel: 'AUDIO',
          label: 'Web Audio Chime',
          status: 'BLOCKED',
          detail: 'Muted by user toggle; visual in-app alert fallback remains active.',
          testedAtUtc: latestChannelResults.AUDIO.testedAtUtc,
        }
      : latestChannelResults.AUDIO;

  const hapticChannel: NotificationChannelTestResult = !hapticSupported
    ? {
        channel: 'HAPTIC',
        label: 'Haptic Vibration',
        status: 'UNSUPPORTED',
        detail:
          'Device or desktop browser does not support hardware haptic vibration (only supported on mobile browsers with Vibration API).',
        testedAtUtc: latestChannelResults.HAPTIC.testedAtUtc,
      }
    : latestChannelResults.HAPTIC;

  return Object.freeze({
    permission,
    notificationApiSupported,
    isSecureContext,
    isEmbeddedIframe,
    audioApiSupported,
    audioUnlocked,
    audioMuted: audioMutedState,
    hapticSupported,
    channels: Object.freeze({
      DESKTOP: desktopChannel,
      IN_APP: latestChannelResults.IN_APP,
      AUDIO: audioChannel,
      HAPTIC: hapticChannel,
    }),
    backgroundCapabilities: buildBackgroundCapabilities(permission, isSecureContext),
    lastSuccessAtUtc,
    lastSuccessSummary,
    lastFailureAtUtc,
    lastFailureReason,
    updatedAtUtc: nowUtcLabel(),
  });
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function requestNotificationPermissionWithDiagnostics(): Promise<{
  permission: NotificationPermissionStatus;
  diagnostics: NotificationDiagnosticsSnapshot;
  guidance: string;
}> {
  const ts = nowUtcLabel();
  if (typeof window === 'undefined' || !('Notification' in window)) {
    lastFailureAtUtc = ts;
    lastFailureReason = 'Browser does not support the Web Notification API.';
    return {
      permission: 'UNSUPPORTED',
      diagnostics: inspectNotificationEnvironment(),
      guidance: 'Browser Notification API is unsupported in this browser. In-app banners and audio chimes remain available.',
    };
  }
  if (!window.isSecureContext) {
    lastFailureAtUtc = ts;
    lastFailureReason = 'Insecure context — browser blocks Notification API outside HTTPS/localhost.';
    return {
      permission: getNormalizedPermissionStatus(),
      diagnostics: inspectNotificationEnvironment(),
      guidance: 'Notifications require a secure HTTPS connection.',
    };
  }

  try {
    const res = await Notification.requestPermission();
    const norm: NotificationPermissionStatus =
      res === 'granted' ? 'GRANTED' : res === 'denied' ? 'DENIED' : 'DEFAULT';
    if (norm === 'GRANTED') {
      lastSuccessAtUtc = ts;
      lastSuccessSummary = 'Browser notification permission granted.';
      latestChannelResults.DESKTOP = {
        channel: 'DESKTOP',
        label: 'Browser Desktop Notification',
        status: 'WORKING',
        detail: 'Permission GRANTED. Run TEST NOTIFICATION to verify OS toast delivery.',
        testedAtUtc: ts,
      };
      return {
        permission: norm,
        diagnostics: inspectNotificationEnvironment(),
        guidance: 'Browser notifications enabled (GRANTED). Click TEST NOTIFICATION to verify delivery.',
      };
    }
    const isIframe = detectEmbeddedIframe();
    const reason =
      norm === 'DENIED'
        ? isIframe
          ? 'Browser denied notifications (embedded preview frames often block Notification prompts). Open app directly in a full browser tab and allow Notifications in Site Settings.'
          : 'Browser notification permission is DENIED. Click the padlock/tune icon in your browser address bar → Site settings → Notifications → Allow, then reload.'
        : 'Permission prompt was dismissed (remains DEFAULT). Click ENABLE NOTIFICATIONS again to allow.';
    lastFailureAtUtc = ts;
    lastFailureReason = reason;
    latestChannelResults.DESKTOP = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'BLOCKED',
      detail: reason,
      testedAtUtc: ts,
    };
    return {
      permission: norm,
      diagnostics: inspectNotificationEnvironment(),
      guidance: reason,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Notification.requestPermission threw an error.';
    lastFailureAtUtc = ts;
    lastFailureReason = reason;
    latestChannelResults.DESKTOP = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'FAILED',
      detail: reason,
      testedAtUtc: ts,
    };
    return {
      permission: getNormalizedPermissionStatus(),
      diagnostics: inspectNotificationEnvironment(),
      guidance: reason,
    };
  }
}

/**
 * Distinct institutional melodic intervals per alert event type.
 */
const CHIME_PROFILES: Record<
  NotificationEventAudioType,
  Array<{ freq: number; startOffset: number; duration: number; type: OscillatorType }>
> = {
  APPROACHING_ZONE: [
    { freq: 587.33, startOffset: 0, duration: 0.14, type: 'sine' },
    { freq: 783.99, startOffset: 0.12, duration: 0.18, type: 'sine' },
  ],
  ZONE_ENTERED: [
    { freq: 659.25, startOffset: 0, duration: 0.12, type: 'triangle' },
    { freq: 880.0, startOffset: 0.1, duration: 0.14, type: 'triangle' },
    { freq: 1046.5, startOffset: 0.22, duration: 0.2, type: 'sine' },
  ],
  LIQUIDITY_SWEEP_DETECTED: [
    { freq: 987.77, startOffset: 0, duration: 0.1, type: 'triangle' },
    { freq: 739.99, startOffset: 0.11, duration: 0.12, type: 'triangle' },
    { freq: 1174.66, startOffset: 0.24, duration: 0.22, type: 'sine' },
  ],
  ENTRY_CONFIRMATION_DETECTED: [
    { freq: 523.25, startOffset: 0, duration: 0.1, type: 'sine' },
    { freq: 659.25, startOffset: 0.09, duration: 0.1, type: 'sine' },
    { freq: 783.99, startOffset: 0.18, duration: 0.12, type: 'sine' },
    { freq: 1046.5, startOffset: 0.28, duration: 0.24, type: 'sine' },
  ],
  SETUP_INVALIDATED: [
    { freq: 440.0, startOffset: 0, duration: 0.16, type: 'sawtooth' },
    { freq: 329.63, startOffset: 0.18, duration: 0.24, type: 'sawtooth' },
  ],
  SETUP_EXPIRED: [
    { freq: 523.25, startOffset: 0, duration: 0.15, type: 'sine' },
    { freq: 440.0, startOffset: 0.16, duration: 0.2, type: 'sine' },
  ],
  TEST: [
    { freq: 783.99, startOffset: 0, duration: 0.12, type: 'sine' },
    { freq: 1046.5, startOffset: 0.12, duration: 0.2, type: 'sine' },
  ],
};

export async function activateAudioChannel(): Promise<{
  status: NotificationChannelStatus;
  detail: string;
  diagnostics: NotificationDiagnosticsSnapshot;
}> {
  const ts = nowUtcLabel();
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    latestChannelResults.AUDIO = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'UNSUPPORTED',
      detail: 'Web Audio API is not supported by this browser; using in-app visual banner fallback.',
      testedAtUtc: ts,
    };
    return {
      status: 'UNSUPPORTED',
      detail: latestChannelResults.AUDIO.detail,
      diagnostics: inspectNotificationEnvironment(),
    };
  }

  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      await sharedAudioCtx.resume();
    }
    if (sharedAudioCtx.state !== 'running') {
      audioUnlockedByGesture = false;
      latestChannelResults.AUDIO = {
        channel: 'AUDIO',
        label: 'Web Audio Chime',
        status: 'BLOCKED',
        detail: `AudioContext remained "${sharedAudioCtx.state}" — browser blocked playback; in-app visual fallback active.`,
        testedAtUtc: ts,
      };
      return {
        status: 'BLOCKED',
        detail: latestChannelResults.AUDIO.detail,
        diagnostics: inspectNotificationEnvironment(),
      };
    }

    audioUnlockedByGesture = true;
    audioMutedState = false;
    try {
      window.localStorage.setItem(AUDIO_MUTE_STORAGE_KEY, 'false');
    } catch {
      // ignore
    }

    const playResult = await playDistinctEventChime('TEST', true);
    return {
      status: playResult.status,
      detail: playResult.detail,
      diagnostics: inspectNotificationEnvironment(),
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Web Audio unlock failed.';
    latestChannelResults.AUDIO = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'FAILED',
      detail: `${detail} — in-app visual alert fallback active.`,
      testedAtUtc: ts,
    };
    lastFailureAtUtc = ts;
    lastFailureReason = `Audio unlock failed: ${detail}`;
    return {
      status: 'FAILED',
      detail: latestChannelResults.AUDIO.detail,
      diagnostics: inspectNotificationEnvironment(),
    };
  }
}

export async function playDistinctEventChime(
  eventType: NotificationEventAudioType = 'TEST',
  fromUserGesture = false
): Promise<NotificationChannelTestResult> {
  const ts = nowUtcLabel();
  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    const res: NotificationChannelTestResult = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'UNSUPPORTED',
      detail: 'Web Audio API unsupported; visual in-app alert fallback active.',
      testedAtUtc: ts,
    };
    latestChannelResults.AUDIO = res;
    return res;
  }

  if (audioMutedState) {
    const res: NotificationChannelTestResult = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'BLOCKED',
      detail: 'Audio is muted by user toggle; visual in-app alert fallback active.',
      testedAtUtc: ts,
    };
    latestChannelResults.AUDIO = res;
    return res;
  }

  if (!fromUserGesture && !audioUnlockedByGesture) {
    const res: NotificationChannelTestResult = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'BLOCKED',
      detail:
        'Browser autoplay policy requires explicit user interaction first. Click ACTIVATE AUDIO to unlock distinct chimes; visual fallback active.',
      testedAtUtc: ts,
    };
    latestChannelResults.AUDIO = res;
    return res;
  }

  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      await sharedAudioCtx.resume();
    }
    if (sharedAudioCtx.state !== 'running') {
      const res: NotificationChannelTestResult = {
        channel: 'AUDIO',
        label: 'Web Audio Chime',
        status: 'BLOCKED',
        detail: `AudioContext state is "${sharedAudioCtx.state}" (blocked by browser); visual fallback active.`,
        testedAtUtc: ts,
      };
      latestChannelResults.AUDIO = res;
      return res;
    }

    audioUnlockedByGesture = true;
    const notes = CHIME_PROFILES[eventType] ?? CHIME_PROFILES.TEST;
    const baseTime = sharedAudioCtx.currentTime;

    for (const note of notes) {
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = note.type;
      osc.frequency.setValueAtTime(note.freq, baseTime + note.startOffset);
      gain.gain.setValueAtTime(0.001, baseTime + note.startOffset);
      gain.gain.linearRampToValueAtTime(0.065, baseTime + note.startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        baseTime + note.startOffset + note.duration
      );
      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(baseTime + note.startOffset);
      osc.stop(baseTime + note.startOffset + note.duration + 0.02);
    }

    const res: NotificationChannelTestResult = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'WORKING',
      detail: `Played distinct ${eventType.replace(/_/g, ' ').toLowerCase()} chime (${notes.length} tones via Web Audio API).`,
      testedAtUtc: ts,
    };
    latestChannelResults.AUDIO = res;
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Audio synthesis failed.';
    const res: NotificationChannelTestResult = {
      channel: 'AUDIO',
      label: 'Web Audio Chime',
      status: 'FAILED',
      detail: `Audio error (${msg}); visual in-app alert fallback active.`,
      testedAtUtc: ts,
    };
    latestChannelResults.AUDIO = res;
    return res;
  }
}

export function playAlertAudioPing(): void {
  void playDistinctEventChime('ZONE_ENTERED', false);
}

function testHapticChannel(pattern: number | number[] = [120, 60, 120]): NotificationChannelTestResult {
  const ts = nowUtcLabel();
  if (!detectHapticHardwareSupport()) {
    const res: NotificationChannelTestResult = {
      channel: 'HAPTIC',
      label: 'Haptic Vibration',
      status: 'UNSUPPORTED',
      detail: 'No hardware vibration motor/mobile Vibration API detected on this device/browser.',
      testedAtUtc: ts,
    };
    latestChannelResults.HAPTIC = res;
    return res;
  }

  try {
    const ok = navigator.vibrate(pattern);
    const res: NotificationChannelTestResult = ok
      ? {
          channel: 'HAPTIC',
          label: 'Haptic Vibration',
          status: 'WORKING',
          detail: 'Device haptic vibration pulse succeeded.',
          testedAtUtc: ts,
        }
      : {
          channel: 'HAPTIC',
          label: 'Haptic Vibration',
          status: 'BLOCKED',
          detail: 'navigator.vibrate() returned false (blocked by browser/OS battery or interaction policy).',
          testedAtUtc: ts,
        };
    latestChannelResults.HAPTIC = res;
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Haptic vibration error.';
    const res: NotificationChannelTestResult = {
      channel: 'HAPTIC',
      label: 'Haptic Vibration',
      status: 'FAILED',
      detail: msg,
      testedAtUtc: ts,
    };
    latestChannelResults.HAPTIC = res;
    return res;
  }
}

function testDesktopChannel(title: string, body: string): NotificationChannelTestResult {
  const ts = nowUtcLabel();
  if (typeof window === 'undefined' || !('Notification' in window)) {
    const res: NotificationChannelTestResult = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'UNSUPPORTED',
      detail: 'Browser Notification API is not supported in this browser.',
      testedAtUtc: ts,
    };
    latestChannelResults.DESKTOP = res;
    return res;
  }
  if (!window.isSecureContext) {
    const res: NotificationChannelTestResult = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'BLOCKED',
      detail: 'Blocked: browser context is not secure (HTTPS or localhost required).',
      testedAtUtc: ts,
    };
    latestChannelResults.DESKTOP = res;
    return res;
  }

  const perm = Notification.permission;
  if (perm === 'denied') {
    const isIframe = detectEmbeddedIframe();
    const res: NotificationChannelTestResult = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'BLOCKED',
      detail: isIframe
        ? 'Permission DENIED (likely restricted inside embedded preview iframe). Open app in top-level tab & allow in Site Settings.'
        : 'Permission DENIED in browser Site Settings. Enable notifications in site permissions and retry.',
      testedAtUtc: ts,
    };
    latestChannelResults.DESKTOP = res;
    return res;
  }
  if (perm !== 'granted') {
    const res: NotificationChannelTestResult = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'BLOCKED',
      detail: 'Permission is DEFAULT (not yet granted). Click ENABLE NOTIFICATIONS first.',
      testedAtUtc: ts,
    };
    latestChannelResults.DESKTOP = res;
    return res;
  }

  try {
    const n = new Notification(title, {
      body,
      tag: `sapphier_notif_${Date.now()}`,
    });
    // Listen for immediate browser error event if OS/sandbox rejects display
    n.onerror = () => {
      latestChannelResults.DESKTOP = {
        channel: 'DESKTOP',
        label: 'Browser Desktop Notification',
        status: 'FAILED',
        detail: 'Notification constructor emitted an error event (blocked by OS or iframe sandbox).',
        testedAtUtc: nowUtcLabel(),
      };
      lastFailureAtUtc = nowUtcLabel();
      lastFailureReason = 'Desktop Notification emitted onerror.';
    };

    const res: NotificationChannelTestResult = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'WORKING',
      detail: 'Browser Notification dispatched successfully with GRANTED permission.',
      testedAtUtc: ts,
    };
    latestChannelResults.DESKTOP = res;
    return res;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Notification instantiation threw an exception.';
    const res: NotificationChannelTestResult = {
      channel: 'DESKTOP',
      label: 'Browser Desktop Notification',
      status: 'FAILED',
      detail: `Failed to instantiate browser notification: ${msg}`,
      testedAtUtc: ts,
    };
    latestChannelResults.DESKTOP = res;
    return res;
  }
}

export async function dispatchVerifiedNotification(params: {
  readonly title: string;
  readonly body: string;
  readonly eventType: NotificationEventAudioType;
  readonly fromUserGesture?: boolean;
  readonly onInAppDispatch?: (title: string, body: string) => boolean;
}): Promise<{
  readonly channels: Readonly<Record<'DESKTOP' | 'IN_APP' | 'AUDIO' | 'HAPTIC', NotificationChannelTestResult>>;
  readonly anyDelivered: boolean;
  readonly diagnostics: NotificationDiagnosticsSnapshot;
}> {
  const ts = nowUtcLabel();

  // 1. In-App Channel
  let inAppRes: NotificationChannelTestResult;
  if (params.onInAppDispatch) {
    try {
      const ok = params.onInAppDispatch(params.title, params.body);
      inAppRes = {
        channel: 'IN_APP',
        label: 'In-App Banner & Toast',
        status: ok ? 'WORKING' : 'FAILED',
        detail: ok
          ? 'In-app banner and toast rendered inside active terminal session.'
          : 'In-app dispatch callback returned false.',
        testedAtUtc: ts,
      };
    } catch (err) {
      inAppRes = {
        channel: 'IN_APP',
        label: 'In-App Banner & Toast',
        status: 'FAILED',
        detail: err instanceof Error ? err.message : 'In-app dispatch threw an error.',
        testedAtUtc: ts,
      };
    }
  } else {
    inAppRes = {
      channel: 'IN_APP',
      label: 'In-App Banner & Toast',
      status: 'WORKING',
      detail: 'In-app notification state updated.',
      testedAtUtc: ts,
    };
  }
  latestChannelResults.IN_APP = inAppRes;

  // 2. Desktop Notification Channel
  const desktopRes = testDesktopChannel(params.title, params.body);

  // 3. Audio Channel (distinct chime per event type)
  const audioRes = await playDistinctEventChime(params.eventType, params.fromUserGesture === true);

  // 4. Haptic Channel
  const hapticRes = testHapticChannel();

  const workingChannels = [desktopRes, inAppRes, audioRes, hapticRes].filter(
    (c) => c.status === 'WORKING'
  );
  const failedOrBlocked = [desktopRes, inAppRes, audioRes, hapticRes].filter(
    (c) => c.status === 'FAILED' || c.status === 'BLOCKED'
  );

  if (workingChannels.length > 0) {
    lastSuccessAtUtc = ts;
    lastSuccessSummary = `${params.title} — delivered via ${workingChannels.map((c) => c.channel).join(', ')}`;
  }
  if (failedOrBlocked.length > 0) {
    lastFailureAtUtc = ts;
    lastFailureReason = failedOrBlocked
      .map((c) => `${c.channel}: ${c.status} (${c.detail})`)
      .join(' | ');
  }

  return {
    channels: Object.freeze({
      DESKTOP: desktopRes,
      IN_APP: inAppRes,
      AUDIO: audioRes,
      HAPTIC: hapticRes,
    }),
    anyDelivered: workingChannels.length > 0,
    diagnostics: inspectNotificationEnvironment(),
  };
}

export function dispatchTerminalNotification(
  title: string,
  body: string,
  eventType: NotificationEventAudioType = 'ZONE_ENTERED'
): void {
  if (typeof window === 'undefined') return;
  void dispatchVerifiedNotification({
    title,
    body,
    eventType,
    fromUserGesture: false,
  });
}
