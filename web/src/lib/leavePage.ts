/** Sends this tab to another address. On its own so that a test can see where. */
export function leavePage(url: string): void {
  window.location.assign(url);
}
