/** Supported, device-local customization of shared UI and sidebar navigation. */
export type ScaleChoice = 'default' | 'compact' | 'spacious'
export interface InterfaceDesign {
  buttonSize: ScaleChoice
  cardSpacing: ScaleChoice
  tableSpacing: ScaleChoice
  hiddenRoutes: string[]
  /** Visible routes collected in a pinned group; permissions still apply. */
  pinnedRoutes: string[]
  /** Route order within each existing navigation group. Unknown routes are ignored. */
  navOrder: Record<string, string[]>
}
export const DEFAULT_INTERFACE_DESIGN: InterfaceDesign = {
  buttonSize: 'default', cardSpacing: 'default', tableSpacing: 'default', hiddenRoutes: [], pinnedRoutes: [], navOrder: {},
}
const protectedRoutes = new Set(['/', '/settings'])
const choice = (value: unknown): ScaleChoice => value === 'compact' || value === 'spacious' ? value : 'default'
const uniqueStrings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v.startsWith('/')))] : []

/** Validate persisted data and keep recovery destinations available. */
export function normalizeInterfaceDesign(value: unknown): InterfaceDesign {
  const input = value && typeof value === 'object' ? value as Partial<InterfaceDesign> : {}
  const navOrder: Record<string, string[]> = {}
  if (input.navOrder && typeof input.navOrder === 'object' && !Array.isArray(input.navOrder)) {
    for (const [id, routes] of Object.entries(input.navOrder)) navOrder[id] = uniqueStrings(routes)
  }
  return {
    buttonSize: choice(input.buttonSize), cardSpacing: choice(input.cardSpacing), tableSpacing: choice(input.tableSpacing),
    hiddenRoutes: uniqueStrings(input.hiddenRoutes).filter((route) => !protectedRoutes.has(route)), pinnedRoutes: uniqueStrings(input.pinnedRoutes), navOrder,
  }
}

/** Unknown entries and newly introduced routes safely fall back to their original order. */
export function orderNavigation<T extends { to: string }>(items: T[], order: string[]): T[] {
  const indices = new Map(order.map((route, index) => [route, index]))
  return items.map((item, index) => ({ item, index })).sort((a, b) => {
    const rankA = indices.get(a.item.to) ?? order.length + a.index
    const rankB = indices.get(b.item.to) ?? order.length + b.index
    return rankA - rankB
  }).map(({ item }) => item)
}
