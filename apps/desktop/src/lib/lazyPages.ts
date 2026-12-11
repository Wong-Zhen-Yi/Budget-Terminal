import { createElement, use, type ComponentType } from 'react'

/**
 * Every page is its own bundle chunk, so a phone does not download and parse all of them
 * before it shows the first one. The desktop window loads them all before rendering
 * (main.tsx); a phone loads the page it opens, then the rest in the background (App.tsx).
 */
interface LazyPage { name: string; preload: () => Promise<unknown> }
const pages: LazyPage[] = []

function lazyPage<Props extends object>(name: string, load: () => Promise<ComponentType<Props>>): ComponentType<Props> {
  let Page: ComponentType<Props> | undefined
  let loading: Promise<unknown> | undefined
  const preload = () => loading ??= load().then(
    component => { Page = component },
    // A failed download may be retried, for example from the page's Try again button.
    error => { loading = undefined; throw error },
  )
  pages.push({ name, preload })
  // Suspend only while the chunk is missing: a loaded page renders at once, with no fallback.
  return function Lazy(props: Props) {
    if (!Page) use(preload())
    return Page ? createElement(Page, props) : null
  }
}

const tabOverrides: Record<string, string> = {
  'dashboard-2': 'DashboardPage', 'dashboard-lite': 'DashboardPage', defeatbeta: 'DefeatBetaPage', youtube: 'YouTubePage',
}

/** Start downloading one page's code by tab id. Unknown ids are ignored. */
export function preloadTab(tabId: string) {
  const name = tabOverrides[tabId] ?? `${tabId.replace(/(?:^|-)(\w)/g, (_, letter: string) => letter.toUpperCase())}Page`
  pages.find(page => page.name === name)?.preload().catch(() => {})
}

/** Load every page's code. Failures stay with the page, which loads its code again when opened. */
export async function preloadPages({ oneAtATime = false, stopped }: { oneAtATime?: boolean; stopped?: () => boolean } = {}) {
  if (!oneAtATime) { await Promise.allSettled(pages.map(page => page.preload())); return }
  for (const page of pages) {
    if (stopped?.()) return
    await page.preload().catch(() => {})
  }
}

export const AgentsPage = lazyPage('AgentsPage', () => import('@/pages/AgentsPage').then(module => module.AgentsPage))
export const AlgosPage = lazyPage('AlgosPage', () => import('@/pages/AlgosPage').then(module => module.AlgosPage))
export const AmznPage = lazyPage('AmznPage', () => import('@/pages/AmznPage').then(module => module.AmznPage))
export const AnthropicPage = lazyPage('AnthropicPage', () => import('@/pages/AnthropicPage').then(module => module.AnthropicPage))
export const ArticlesPage = lazyPage('ArticlesPage', () => import('@/pages/ArticlesPage').then(module => module.ArticlesPage))
export const AvgoPage = lazyPage('AvgoPage', () => import('@/pages/AvgoPage').then(module => module.AvgoPage))
export const BacktestPage = lazyPage('BacktestPage', () => import('@/pages/BacktestPage').then(module => module.BacktestPage))
export const BetaPage = lazyPage('BetaPage', () => import('@/pages/BetaPage').then(module => module.BetaPage))
export const BitcoinPage = lazyPage('BitcoinPage', () => import('@/pages/BitcoinPage').then(module => module.BitcoinPage))
export const BmnrPage = lazyPage('BmnrPage', () => import('@/pages/BmnrPage').then(module => module.BmnrPage))
export const BondsPage = lazyPage('BondsPage', () => import('@/pages/BondsPage').then(module => module.BondsPage))
export const BrowserPage = lazyPage('BrowserPage', () => import('@/pages/BrowserPage').then(module => module.BrowserPage))
export const CalendarPage = lazyPage('CalendarPage', () => import('@/pages/CalendarPage').then(module => module.CalendarPage))
export const CardsPage = lazyPage('CardsPage', () => import('@/pages/CardsPage').then(module => module.CardsPage))
export const ChartsPage = lazyPage('ChartsPage', () => import('@/pages/ChartsPage').then(module => module.ChartsPage))
export const CryptoPage = lazyPage('CryptoPage', () => import('@/pages/CryptoPage').then(module => module.CryptoPage))
export const DashboardPage = lazyPage('DashboardPage', () => import('@/pages/DashboardPage').then(module => module.DashboardPage))
export const DefeatBetaPage = lazyPage('DefeatBetaPage', () => import('@/pages/DefeatBetaPage').then(module => module.DefeatBetaPage))
export const DictionaryPage = lazyPage('DictionaryPage', () => import('@/pages/DictionaryPage').then(module => module.DictionaryPage))
export const EconomicPage = lazyPage('EconomicPage', () => import('@/pages/EconomicPage').then(module => module.EconomicPage))
export const EtfPage = lazyPage('EtfPage', () => import('@/pages/EtfPage').then(module => module.EtfPage))
export const EthPage = lazyPage('EthPage', () => import('@/pages/EthPage').then(module => module.EthPage))
export const FocusDashboardPage = lazyPage('FocusDashboardPage', () => import('@/pages/FocusDashboardPage').then(module => module.FocusDashboardPage))
export const ForexPage = lazyPage('ForexPage', () => import('@/pages/ForexPage').then(module => module.ForexPage))
export const FundamentalsPage = lazyPage('FundamentalsPage', () => import('@/pages/FundamentalsPage').then(module => module.FundamentalsPage))
export const GlobalPage = lazyPage('GlobalPage', () => import('@/pages/GlobalPage').then(module => module.GlobalPage))
export const GoldPage = lazyPage('GoldPage', () => import('@/pages/GoldPage').then(module => module.GoldPage))
export const GooglPage = lazyPage('GooglPage', () => import('@/pages/GooglPage').then(module => module.GooglPage))
export const HeatmapPage = lazyPage('HeatmapPage', () => import('@/pages/HeatmapPage').then(module => module.HeatmapPage))
export const HimsPage = lazyPage('HimsPage', () => import('@/pages/HimsPage').then(module => module.HimsPage))
export const HomebuildersPage = lazyPage('HomebuildersPage', () => import('@/pages/HomebuildersPage').then(module => module.HomebuildersPage))
export const HoodPage = lazyPage('HoodPage', () => import('@/pages/HoodPage').then(module => module.HoodPage))
export const InstitutionsPage = lazyPage('InstitutionsPage', () => import('@/pages/InstitutionsPage').then(module => module.InstitutionsPage))
export const IpoPage = lazyPage('IpoPage', () => import('@/pages/IpoPage').then(module => module.IpoPage))
export const MacroPage = lazyPage('MacroPage', () => import('@/pages/MacroPage').then(module => module.MacroPage))
export const MarketCapPage = lazyPage('MarketCapPage', () => import('@/pages/MarketCapPage').then(module => module.MarketCapPage))
export const MemoryPage = lazyPage('MemoryPage', () => import('@/pages/MemoryPage').then(module => module.MemoryPage))
export const MoneyPage = lazyPage('MoneyPage', () => import('@/pages/MoneyPage').then(module => module.MoneyPage))
export const MuPage = lazyPage('MuPage', () => import('@/pages/MuPage').then(module => module.MuPage))
export const NewsLitePage = lazyPage('NewsLitePage', () => import('@/pages/NewsLitePage').then(module => module.NewsLitePage))
export const NewsPage = lazyPage('NewsPage', () => import('@/pages/NewsPage').then(module => module.NewsPage))
export const NotificationsPage = lazyPage('NotificationsPage', () => import('@/pages/NotificationsPage').then(module => module.NotificationsPage))
export const NvdaPage = lazyPage('NvdaPage', () => import('@/pages/NvdaPage').then(module => module.NvdaPage))
export const OilPage = lazyPage('OilPage', () => import('@/pages/OilPage').then(module => module.OilPage))
export const OptionsPage = lazyPage('OptionsPage', () => import('@/pages/OptionsPage').then(module => module.OptionsPage))
export const PersonalFinancePage = lazyPage('PersonalFinancePage', () => import('@/pages/PersonalFinancePage').then(module => module.PersonalFinancePage))
export const PltrPage = lazyPage('PltrPage', () => import('@/pages/PltrPage').then(module => module.PltrPage))
export const PoliticsPage = lazyPage('PoliticsPage', () => import('@/pages/PoliticsPage').then(module => module.PoliticsPage))
export const PolymarketPage = lazyPage('PolymarketPage', () => import('@/pages/PolymarketPage').then(module => module.PolymarketPage))
export const PortfolioPage = lazyPage('PortfolioPage', () => import('@/pages/PortfolioPage').then(module => module.PortfolioPage))
export const PreMarketPage = lazyPage('PreMarketPage', () => import('@/pages/PreMarketPage').then(module => module.PreMarketPage))
export const PricePage = lazyPage('PricePage', () => import('@/pages/PricePage').then(module => module.PricePage))
export const ProjectionsPage = lazyPage('ProjectionsPage', () => import('@/pages/ProjectionsPage').then(module => module.ProjectionsPage))
export const QuantPage = lazyPage('QuantPage', () => import('@/pages/QuantPage').then(module => module.QuantPage))
export const ScorecardPage = lazyPage('ScorecardPage', () => import('@/pages/ScorecardPage').then(module => module.ScorecardPage))
export const SemiconductorsPage = lazyPage('SemiconductorsPage', () => import('@/pages/SemiconductorsPage').then(module => module.SemiconductorsPage))
export const SettingsPage = lazyPage('SettingsPage', () => import('@/pages/SettingsPage').then(module => module.SettingsPage))
export const SofiPage = lazyPage('SofiPage', () => import('@/pages/SofiPage').then(module => module.SofiPage))
export const Sp500MapPage = lazyPage('Sp500MapPage', () => import('@/pages/Sp500MapPage').then(module => module.Sp500MapPage))
export const Sp500Page = lazyPage('Sp500Page', () => import('@/pages/Sp500Page').then(module => module.Sp500Page))
export const StockDiscoveryPage = lazyPage('StockDiscoveryPage', () => import('@/pages/StockDiscoveryPage').then(module => module.StockDiscoveryPage))
export const StocksPage = lazyPage('StocksPage', () => import('@/pages/StocksPage').then(module => module.StocksPage))
export const TechnicalScreenPage = lazyPage('TechnicalScreenPage', () => import('@/pages/TechnicalScreenPage').then(module => module.TechnicalScreenPage))
export const TradingVolumesPage = lazyPage('TradingVolumesPage', () => import('@/pages/TradingVolumesPage').then(module => module.TradingVolumesPage))
export const UpDownPage = lazyPage('UpDownPage', () => import('@/pages/UpDownPage').then(module => module.UpDownPage))
export const ValuationPage = lazyPage('ValuationPage', () => import('@/pages/ValuationPage').then(module => module.ValuationPage))
export const VstPage = lazyPage('VstPage', () => import('@/pages/VstPage').then(module => module.VstPage))
export const YouTubePage = lazyPage('YouTubePage', () => import('@/pages/YouTubePage').then(module => module.YouTubePage))
