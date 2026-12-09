import { Type } from '@angular/core';

export type NavTab = 'home' | 'positions' | 'plans' | 'goals' | 'agent';

export interface ScreenDef {
  /** Mockup code, e.g. `2.1`. */
  code: string;
  /** Mockup title. */
  title: string;
  /** Route path (no leading slash). */
  path: string;
  /**
   * Example URL for screens with params (used by the screen index). Mockup slugs stand in for API ids: the index
   * replaces them with real ids of the signed-in user when it can.
   */
  example?: string;
  /** Show the bottom navigation bar. */
  nav: boolean;
  /** Active bottom-nav tab. */
  tab?: NavTab;
  load: () => Promise<Type<unknown>>;
}

/**
 * Every screen of the mockups (material-you.pdf / material-you.html), in mockup order.
 * Routes, the bottom bar and the /screens index are generated from this list.
 * Static paths must come before `:param` siblings.
 */
export const SCREENS: ScreenDef[] = [
  // 1 · Onboarding, accesso, sicurezza
  { code: '1.1', title: 'Benvenuto', path: 'welcome', nav: false, load: () => import('../../features/onboarding/pages/welcome-page/welcome-page').then((m) => m.WelcomePage) },
  { code: '1.2', title: 'Il tuo piano', path: 'onboarding/plan', nav: false, load: () => import('../../features/onboarding/pages/plan-setup-page/plan-setup-page').then((m) => m.PlanSetupPage) },
  { code: '1.3', title: 'Collega', path: 'onboarding/connect', nav: false, load: () => import('../../features/onboarding/pages/connect-sources-page/connect-sources-page').then((m) => m.ConnectSourcesPage) },
  { code: '1.4', title: 'Accedi', path: 'login', nav: false, load: () => import('../../features/onboarding/pages/login-page/login-page').then((m) => m.LoginPage) },
  { code: '1.4a', title: 'Crea account', path: 'register', nav: false, load: () => import('../../features/onboarding/pages/register-page/register-page').then((m) => m.RegisterPage) },
  { code: '1.4b', title: 'Password dimenticata', path: 'forgot-password', nav: false, load: () => import('../../features/onboarding/pages/forgot-password-page/forgot-password-page').then((m) => m.ForgotPasswordPage) },
  { code: '1.4c', title: 'Nuova password', path: 'reset-password', nav: false, load: () => import('../../features/onboarding/pages/reset-password-page/reset-password-page').then((m) => m.ResetPasswordPage) },
  { code: '1.4d', title: 'Conferma email', path: 'verify-email', nav: false, load: () => import('../../features/onboarding/pages/verify-email-page/verify-email-page').then((m) => m.VerifyEmailPage) },
  { code: '1.5', title: 'Verifica in due passaggi', path: 'login/2fa', nav: false, load: () => import('../../features/onboarding/pages/two-factor-page/two-factor-page').then((m) => m.TwoFactorPage) },
  { code: '1.6', title: "Chi usa l'app", path: 'profiles', nav: false, load: () => import('../../features/onboarding/pages/profile-picker-page/profile-picker-page').then((m) => m.ProfilePickerPage) },
  { code: '1.7', title: 'Sblocco PIN', path: 'unlock', nav: false, load: () => import('../../features/onboarding/pages/pin-unlock-page/pin-unlock-page').then((m) => m.PinUnlockPage) },
  { code: '1.8', title: 'Sicurezza', path: 'settings/security', nav: false, load: () => import('../../features/settings/pages/security-page/security-page').then((m) => m.SecurityPage) },
  { code: '1.9', title: 'Protezione dispositivo', path: 'settings/device', nav: false, load: () => import('../../features/settings/pages/device-protection-page/device-protection-page').then((m) => m.DeviceProtectionPage) },
  { code: '1.10', title: 'Privacy AI', path: 'settings/ai-privacy', nav: false, load: () => import('../../features/settings/pages/ai-privacy-page/ai-privacy-page').then((m) => m.AiPrivacyPage) },

  // 2 · Home e analisi
  { code: '2.1', title: 'Home', path: 'home', nav: true, tab: 'home', load: () => import('../../features/home/pages/home-page/home-page').then((m) => m.HomePage) },
  { code: '2.2', title: 'Dettaglio allocazione', path: 'home/allocation/:category', example: 'home/allocation/liquidita', nav: true, tab: 'home', load: () => import('../../features/home/pages/allocation-detail-page/allocation-detail-page').then((m) => m.AllocationDetailPage) },
  { code: '2.3', title: 'Statistiche', path: 'stats', nav: true, tab: 'home', load: () => import('../../features/insights/pages/stats-page/stats-page').then((m) => m.StatsPage) },
  { code: '2.4', title: 'Rischio', path: 'risk', nav: true, tab: 'home', load: () => import('../../features/insights/pages/risk-page/risk-page').then((m) => m.RiskPage) },
  { code: '2.5', title: 'Mercati', path: 'markets', nav: true, tab: 'home', load: () => import('../../features/markets/pages/markets-page/markets-page').then((m) => m.MarketsPage) },
  { code: '2.6', title: 'Mercato Bitcoin', path: 'markets/:symbol', example: 'markets/btc', nav: false, load: () => import('../../features/markets/pages/market-detail-page/market-detail-page').then((m) => m.MarketDetailPage) },
  { code: '2.7', title: 'Categorie', path: 'home/categories', nav: false, load: () => import('../../features/home/pages/categories-page/categories-page').then((m) => m.CategoriesPage) },

  // 3 · Collegamenti e posizioni
  { code: '3.1', title: 'Collegamenti', path: 'connections', nav: false, load: () => import('../../features/positions/pages/connections-page/connections-page').then((m) => m.ConnectionsPage) },
  { code: '3.2', title: 'Scegli piattaforma', path: 'connections/new', nav: false, load: () => import('../../features/positions/pages/platform-picker-page/platform-picker-page').then((m) => m.PlatformPickerPage) },
  { code: '3.3', title: 'Posizioni', path: 'positions', nav: true, tab: 'positions', load: () => import('../../features/positions/pages/positions-page/positions-page').then((m) => m.PositionsPage) },
  { code: '3.5', title: 'Cerca strumento', path: 'positions/search', nav: false, load: () => import('../../features/positions/pages/instrument-search-page/instrument-search-page').then((m) => m.InstrumentSearchPage) },
  { code: '3.6', title: 'Nuova posizione', path: 'positions/new', nav: false, load: () => import('../../features/positions/pages/new-position-page/new-position-page').then((m) => m.NewPositionPage) },
  { code: '3.7', title: 'Importa con AI', path: 'positions/import', nav: false, load: () => import('../../features/positions/pages/ai-import-page/ai-import-page').then((m) => m.AiImportPage) },
  { code: '3.4', title: 'Dettaglio posizione', path: 'positions/:id', example: 'positions/btc-kraken', nav: false, load: () => import('../../features/positions/pages/position-detail-page/position-detail-page').then((m) => m.PositionDetailPage) },

  // 4 · Piani
  { code: '4.1', title: 'I miei piani', path: 'plans', nav: true, tab: 'plans', load: () => import('../../features/plans/pages/plans-page/plans-page').then((m) => m.PlansPage) },
  { code: '4.2', title: 'Nuovo piano · Versamenti mensili', path: 'plans/new', nav: false, load: () => import('../../features/plans/pages/plan-builder-page/plan-builder-page').then((m) => m.PlanBuilderPage) },
  { code: '4.3', title: 'Approva piano', path: 'plans/approve', nav: false, load: () => import('../../features/plans/pages/plan-approval-page/plan-approval-page').then((m) => m.PlanApprovalPage) },
  { code: '4.4', title: 'Piano mensile', path: 'plans/monthly', nav: true, tab: 'plans', load: () => import('../../features/plans/pages/monthly-plan-page/monthly-plan-page').then((m) => m.MonthlyPlanPage) },
  { code: '4.5', title: 'Target del patrimonio', path: 'plans/targets', nav: false, load: () => import('../../features/plans/pages/targets-page/targets-page').then((m) => m.TargetsPage) },
  { code: '4.6', title: 'Ribilancia', path: 'plans/rebalance', nav: false, load: () => import('../../features/plans/pages/rebalance-page/rebalance-page').then((m) => m.RebalancePage) },
  { code: '4.7', title: 'Versioni del piano', path: 'plans/versions', nav: false, load: () => import('../../features/plans/pages/plan-versions-page/plan-versions-page').then((m) => m.PlanVersionsPage) },
  { code: '4.8', title: 'Versione del piano', path: 'plans/versions/:id', example: 'plans/versions/v1', nav: false, load: () => import('../../features/plans/pages/plan-version-page/plan-version-page').then((m) => m.PlanVersionPage) },

  // 5 · Budget, costi e tasse
  { code: '5.1', title: 'Budget mensile', path: 'budget', nav: true, tab: 'home', load: () => import('../../features/budget/pages/budget-page/budget-page').then((m) => m.BudgetPage) },
  { code: '5.7', title: 'Spese del mese', path: 'budget/expenses', nav: true, tab: 'home', load: () => import('../../features/budget/pages/expenses-page/expenses-page').then((m) => m.ExpensesPage) },
  { code: '5.2', title: 'Costi ricorrenti', path: 'budget/recurring', nav: true, tab: 'home', load: () => import('../../features/budget/pages/recurring-costs-page/recurring-costs-page').then((m) => m.RecurringCostsPage) },
  { code: '5.3', title: 'Dettaglio prestito', path: 'budget/loans/:id', example: 'budget/loans/auto', nav: false, load: () => import('../../features/budget/pages/loan-detail-page/loan-detail-page').then((m) => m.LoanDetailPage) },
  { code: '5.4', title: 'Tasse e costi', path: 'taxes', nav: true, tab: 'home', load: () => import('../../features/budget/pages/taxes-page/taxes-page').then((m) => m.TaxesPage) },
  { code: '5.5', title: 'Costi degli investimenti', path: 'costs', nav: true, tab: 'home', load: () => import('../../features/budget/pages/investment-costs-page/investment-costs-page').then((m) => m.InvestmentCostsPage) },
  { code: '5.6', title: 'Simulatore costi', path: 'costs/simulator', nav: false, load: () => import('../../features/budget/pages/cost-simulator-page/cost-simulator-page').then((m) => m.CostSimulatorPage) },

  // 6 · Obiettivi
  { code: '6.1', title: 'Obiettivi', path: 'goals', nav: true, tab: 'goals', load: () => import('../../features/goals/pages/goals-page/goals-page').then((m) => m.GoalsPage) },
  { code: '6.2', title: 'Nuovo obiettivo', path: 'goals/new', nav: false, load: () => import('../../features/goals/pages/new-goal-page/new-goal-page').then((m) => m.NewGoalPage) },
  { code: '6.3', title: 'Dettaglio obiettivo', path: 'goals/:id', example: 'goals/giappone-2027', nav: false, load: () => import('../../features/goals/pages/goal-detail-page/goal-detail-page').then((m) => m.GoalDetailPage) },

  // 7 · Agente
  { code: '7.1', title: 'Agente', path: 'agent', nav: true, tab: 'agent', load: () => import('../../features/agent/pages/agent-page/agent-page').then((m) => m.AgentPage) },
  { code: '7.2', title: 'Agente · Chat', path: 'agent/chat', nav: false, load: () => import('../../features/agent/pages/agent-chat-page/agent-chat-page').then((m) => m.AgentChatPage) },
  { code: '7.3', title: 'Attività agente', path: 'agent/activity', nav: true, tab: 'agent', load: () => import('../../features/agent/pages/agent-activity-page/agent-activity-page').then((m) => m.AgentActivityPage) },
  { code: '7.4', title: 'Esecuzione agente', path: 'agent/runs/:id', example: 'agent/runs/1014', nav: false, load: () => import('../../features/agent/pages/agent-run-page/agent-run-page').then((m) => m.AgentRunPage) },
  { code: '7.5', title: 'Report del mattino', path: 'agent/reports/morning', nav: false, load: () => import('../../features/agent/pages/morning-report-page/morning-report-page').then((m) => m.MorningReportPage) },
  { code: '7.6', title: 'Report settimanale', path: 'agent/reports/weekly', nav: false, load: () => import('../../features/agent/pages/weekly-report-page/weekly-report-page').then((m) => m.WeeklyReportPage) },
  { code: '7.7', title: 'Archivio report', path: 'agent/reports', nav: true, tab: 'agent', load: () => import('../../features/agent/pages/reports-archive-page/reports-archive-page').then((m) => m.ReportsArchivePage) },
  { code: '7.8', title: 'Briefing AI', path: 'agent/briefing', nav: false, load: () => import('../../features/agent/pages/briefing-page/briefing-page').then((m) => m.BriefingPage) },
  { code: '7.9', title: 'Notizie filtrate', path: 'agent/news', nav: true, tab: 'agent', load: () => import('../../features/agent/pages/news-page/news-page').then((m) => m.NewsPage) },
  { code: '7.10', title: "Sveglie dell'agente", path: 'agent/alarms', nav: false, load: () => import('../../features/agent/pages/alarms-page/alarms-page').then((m) => m.AlarmsPage) },
  { code: '7.11', title: 'Nuova automazione', path: 'agent/automations/new', nav: false, load: () => import('../../features/agent/pages/new-automation-page/new-automation-page').then((m) => m.NewAutomationPage) },
  { code: '7.12', title: 'Memoria agente', path: 'agent/memory', nav: false, load: () => import('../../features/agent/pages/agent-memory-page/agent-memory-page').then((m) => m.AgentMemoryPage) },
  { code: '7.13', title: 'Widget su misura', path: 'agent/widgets/:id', example: 'agent/widgets/nvidia', nav: false, load: () => import('../../features/agent/pages/custom-widget-page/custom-widget-page').then((m) => m.CustomWidgetPage) },

  // 8 · Conti e famiglia
  { code: '8.1', title: 'Cambia conto', path: 'accounts/switch', nav: false, load: () => import('../../features/accounts/pages/account-switcher-page/account-switcher-page').then((m) => m.AccountSwitcherPage) },
  { code: '8.2', title: 'Patrimonio famiglia', path: 'family', nav: true, tab: 'home', load: () => import('../../features/accounts/pages/family-page/family-page').then((m) => m.FamilyPage) },
  { code: '8.3', title: 'Nuovo conto', path: 'accounts/new', nav: false, load: () => import('../../features/accounts/pages/new-account-page/new-account-page').then((m) => m.NewAccountPage) },
  { code: '8.6', title: 'Conto figlio', path: 'accounts/child/:id', example: 'accounts/child/ethan', nav: true, tab: 'home', load: () => import('../../features/accounts/pages/child-account-page/child-account-page').then((m) => m.ChildAccountPage) },
  { code: '8.4', title: 'Membri e permessi', path: 'accounts/:id/members', example: 'accounts/cointestato/members', nav: false, load: () => import('../../features/accounts/pages/members-page/members-page').then((m) => m.MembersPage) },
  { code: '8.5', title: 'Invita persona', path: 'accounts/:id/invite', example: 'accounts/cointestato/invite', nav: false, load: () => import('../../features/accounts/pages/invite-page/invite-page').then((m) => m.InvitePage) },
  { code: '8.7', title: 'Invito ricevuto', path: 'invitations/:token', example: 'invitations/esempio', nav: false, load: () => import('../../features/accounts/pages/invitation-page/invitation-page').then((m) => m.InvitationPage) },
];
