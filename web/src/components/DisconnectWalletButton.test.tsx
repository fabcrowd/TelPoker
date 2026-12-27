import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  refresh: vi.fn(),
  resolveWallet: vi.fn(),
  disconnectWallet: vi.fn(),
  apiRequest: vi.fn(),
  isRemoteProvider: vi.fn(() => false),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }) }));
vi.mock("../lib/wallet", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/wallet")>();
  return { ...actual, resolveWallet: mocks.resolveWallet, disconnectWallet: mocks.disconnectWallet };
});
vi.mock("../lib/remoteWallet", () => ({ isRemoteProvider: mocks.isRemoteProvider }));
vi.mock("../lib/api", () => ({ apiRequest: mocks.apiRequest }));

import { DisconnectWalletButton } from "./DisconnectWalletButton";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  mocks.isRemoteProvider.mockReturnValue(false);
});

describe("DisconnectWalletButton", () => {
  it("revokes the wallet, signs out, and returns to sign-in", async () => {
    const provider = { request: vi.fn() };
    mocks.resolveWallet.mockResolvedValue({ provider, wallets: [] });
    mocks.disconnectWallet.mockResolvedValue("revoked");
    mocks.apiRequest.mockResolvedValue({ data: {} });
    render(<DisconnectWalletButton />);
    fireEvent.click(screen.getByTestId("disconnect-wallet"));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login"));
    expect(mocks.disconnectWallet).toHaveBeenCalledWith(provider);
    expect(mocks.apiRequest).toHaveBeenCalledWith("/api/auth/logout", { method: "POST" });
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("sends the player to the manual disconnect note when the wallet cannot revoke", async () => {
    mocks.resolveWallet.mockResolvedValue({ provider: { request: vi.fn() }, wallets: [] });
    mocks.disconnectWallet.mockResolvedValue("unsupported");
    mocks.apiRequest.mockResolvedValue({ data: {} });
    render(<DisconnectWalletButton />);
    fireEvent.click(screen.getByTestId("disconnect-wallet"));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login?wallet=manual"));
  });

  it("stays signed in when the player declines the wallet prompt", async () => {
    mocks.resolveWallet.mockResolvedValue({ provider: { request: vi.fn() }, wallets: [] });
    mocks.disconnectWallet.mockRejectedValue({ code: 4001, message: "User rejected the request." });
    render(<DisconnectWalletButton />);
    fireEvent.click(screen.getByTestId("disconnect-wallet"));
    await waitFor(() => expect(screen.getByTestId("disconnect-error").textContent).toBe("You declined the request in your wallet. Nothing was signed."));
    expect(mocks.apiRequest).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
