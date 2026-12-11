import { useEffect } from 'react';
import { ArgonTerminalShell } from './components/ArgonTerminalShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FloatingPositionCalculatorOverlay } from './components/FloatingPositionCalculatorOverlay';
import {
  CreateAlertDialog,
  PlaceTradeDialog,
  TradeHistoryCsvExportDialog,
} from './components/GlobalModals';
import { AlertsScreen } from './screens/AlertsScreen';
import { AnalyticsScreen } from './screens/AnalyticsScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { MarketsScreen } from './screens/MarketsScreen';
import { NewsScreen } from './screens/NewsScreen';
import { NotificationHistoryScreen } from './screens/NotificationHistoryScreen';
import { RiskDeskScreen } from './screens/RiskDeskScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { BackupRecoveryScreen } from './screens/BackupRecoveryScreen';
import { StrategyLabScreen } from './screens/StrategyLabScreen';
import { useArgonStore } from './store/useArgonStore';

function ArgonTerminalApp() {
  const initWorkspace = useArgonStore((s) => s.initWorkspace);
  const activeScreen = useArgonStore((s) => s.activeScreen);
  const setActiveScreen = useArgonStore((s) => s.setActiveScreen);
  const createAlertOpen = useArgonStore((s) => s.createAlertModal.open);
  const closeCreateAlertModal = useArgonStore((s) => s.closeCreateAlertModal);
  const placeTradeOpen = useArgonStore((s) => s.placeTradeModal.open);
  const closePlaceTradeModal = useArgonStore((s) => s.closePlaceTradeModal);
  const csvExportOpen = useArgonStore((s) => s.csvExportOpen);
  const setCsvExportOpen = useArgonStore((s) => s.setCsvExportOpen);
  const floatingCalcOpen = useArgonStore((s) => s.floatingCalcOpen);
  const setFloatingCalcOpen = useArgonStore((s) => s.setFloatingCalcOpen);

  useEffect(() => {
    const cleanup = initWorkspace();
    return cleanup;
  }, [initWorkspace]);

  // Global Escape / Back keyboard navigation handler
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (createAlertOpen) {
        closeCreateAlertModal();
      } else if (placeTradeOpen) {
        closePlaceTradeModal();
      } else if (csvExportOpen) {
        setCsvExportOpen(false);
      } else if (floatingCalcOpen) {
        setFloatingCalcOpen(false);
      } else if (
        activeScreen === 'ALERTS' ||
        activeScreen === 'HISTORY' ||
        activeScreen === 'SETTINGS' ||
        activeScreen === 'BACKUP_RECOVERY'
      ) {
        setActiveScreen('DASHBOARD');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    createAlertOpen,
    placeTradeOpen,
    csvExportOpen,
    floatingCalcOpen,
    activeScreen,
    closeCreateAlertModal,
    closePlaceTradeModal,
    setCsvExportOpen,
    setFloatingCalcOpen,
    setActiveScreen,
  ]);

  const renderScreen = () => {
    switch (activeScreen) {
      case 'MARKETS':
        return <MarketsScreen />;
      case 'ANALYTICS':
        return <AnalyticsScreen />;
      case 'STRATEGY_LAB':
        return <StrategyLabScreen />;
      case 'RISK_DESK':
        return <RiskDeskScreen />;
      case 'ALERTS':
        return <AlertsScreen />;
      case 'HISTORY':
        return <NotificationHistoryScreen />;
      case 'NEWS':
        return <NewsScreen />;
      case 'BACKUP_RECOVERY':
        return <BackupRecoveryScreen />;
      case 'SETTINGS':
        return <SettingsScreen />;
      case 'DASHBOARD':
      default:
        return <DashboardScreen />;
    }
  };

  return (
    <>
      <ArgonTerminalShell>
        <ErrorBoundary key={activeScreen} variant="screen" sectionName={activeScreen}>
          {renderScreen()}
        </ErrorBoundary>
      </ArgonTerminalShell>
      <FloatingPositionCalculatorOverlay />
      <CreateAlertDialog />
      <PlaceTradeDialog />
      <TradeHistoryCsvExportDialog />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ArgonTerminalApp />
    </ErrorBoundary>
  );
}
