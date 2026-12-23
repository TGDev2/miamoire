/** The three places of the application, in the order of the bar. */
export const TABS = [
  { route: 'today', label: 'À table' },
  { route: 'index', label: 'Placards' },
  { route: 'shopping-list', label: 'Courses' },
] as const;

export type TabRoute = (typeof TABS)[number]['route'];

/** Screens that keep the bar without having a place in it: which tab they are reached from. */
const PARENTS: Record<string, TabRoute> = { cook: 'today', profile: 'index' };

/** The tab to light up for a route; `null` for the scanner, which the round button opens. */
export function litTab(route: string): TabRoute | null {
  const own = TABS.find((tab) => tab.route === route);
  return own?.route ?? PARENTS[route] ?? null;
}
