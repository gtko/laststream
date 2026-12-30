interface MotionHooks {
  enterView(el: HTMLElement): void;
  returnView(el: HTMLElement): void;
  navProgress(): () => void;
  nav(route: () => void): void;
  shell(): void;
  pageBar(tabs: string): string;
}
export const motionHooks: MotionHooks = {
  enterView: () => {},
  returnView: () => {},
  navProgress: () => () => {},
  nav: (route) => route(),
  shell: () => {},
  pageBar: () => '',
};
