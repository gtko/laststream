const INTENT_MS = 500;

export function intentTimer(ms = INTENT_MS) {
  let id: ReturnType<typeof setTimeout> | null = null;
  return {
    arm(fn: () => void) {
      clearTimeout(id as ReturnType<typeof setTimeout>);
      id = setTimeout(() => {
        id = null;
        fn();
      }, ms);
    },
    cancel() {
      clearTimeout(id as ReturnType<typeof setTimeout>);
      id = null;
    },
    pending: () => id !== null,
  };
}
