import {
  TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS,
  TWELVE_DATA_WEBSOCKET_SUSPENDED,
  validateTwelveDataEnvironment,
  type TwelveDataEnvValidation,
} from './twelveDataConfig.ts';
import {
  verifyTwelveDataRestAuth,
  type TwelveDataRestAuthResult,
} from './twelveDataService.ts';

export interface DiagnoseTwelveDataXauAuthOptions {
  symbol?: string;
  logToConsole?: boolean;
  force?: boolean;
}

export interface DiagnoseTwelveDataXauAuthReport {
  provider: 'Twelve Data';
  mode: 'REST_ONLY' | 'REST_AND_WS';
  websocketSuspended: boolean;
  symbolRequested: string;
  authenticated: boolean;
  status:
    | 'CONNECTED'
    | 'AUTHENTICATION_FAILED'
    | 'RATE_LIMIT_REACHED'
    | 'LIMITED_ACCESS'
    | 'DISCONNECTED';
  summary: string;
  keyValidation: TwelveDataEnvValidation;
  restAuthentication: TwelveDataRestAuthResult;
  replaceKeyInstructions: string | null;
  checkedAtUtc: string;
}

/**
 * Controlled Twelve Data REST authentication diagnostic helper.
 * Delegates directly to `validateTwelveDataEnvironment` and `verifyTwelveDataRestAuth`
 * without ever logging or exposing any characters of `TWELVE_DATA_API_KEY`.
 */
export async function diagnoseTwelveDataXauAuth(
  options: DiagnoseTwelveDataXauAuthOptions = {}
): Promise<DiagnoseTwelveDataXauAuthReport> {
  const symbolRequested =
    typeof options.symbol === 'string' && options.symbol.trim().length > 0
      ? options.symbol.trim().toUpperCase()
      : 'AAPL';

  const keyValidation = validateTwelveDataEnvironment();
  const restAuthentication = await verifyTwelveDataRestAuth(symbolRequested, {
    compareQueryIf401: true,
    force: options.force ?? false,
  });

  const status: DiagnoseTwelveDataXauAuthReport['status'] = restAuthentication.authenticated
    ? 'CONNECTED'
    : restAuthentication.classification === 'INVALID_OR_REJECTED_KEY' ||
        restAuthentication.classification === 'MISSING_SECRET'
      ? 'AUTHENTICATION_FAILED'
      : restAuthentication.classification === 'RATE_LIMIT_EXCEEDED'
        ? 'RATE_LIMIT_REACHED'
        : restAuthentication.classification === 'INSUFFICIENT_PLAN_PERMISSIONS'
          ? 'LIMITED_ACCESS'
          : 'DISCONNECTED';

  const needsKeyReplacement =
    !keyValidation.configured ||
    restAuthentication.classification === 'INVALID_OR_REJECTED_KEY' ||
    restAuthentication.classification === 'MISSING_SECRET';

  if (options.logToConsole) {
    console.info(
      `[TwelveDataDiagnose] ${keyValidation.statusLine} | symbol=${symbolRequested} | status=${status} | classification=${restAuthentication.classification} | summary=${restAuthentication.summary}`
    );
  }

  return {
    provider: 'Twelve Data',
    mode: TWELVE_DATA_WEBSOCKET_SUSPENDED ? 'REST_ONLY' : 'REST_AND_WS',
    websocketSuspended: TWELVE_DATA_WEBSOCKET_SUSPENDED,
    symbolRequested,
    authenticated: restAuthentication.authenticated,
    status,
    summary: restAuthentication.summary,
    keyValidation,
    restAuthentication,
    replaceKeyInstructions: needsKeyReplacement ? TWELVE_DATA_REPLACE_KEY_INSTRUCTIONS : null,
    checkedAtUtc: new Date().toISOString(),
  };
}
