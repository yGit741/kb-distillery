import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DataSourceProvider } from "@/api";
import { withFlag } from "@/flags/testing";
import { mockDataSource } from "@/test/datasource";
import { NeighbourCheck, neighboursRequest, useChatNeighbours } from "./neighbours";

const file = { kb: "mine", k: 10, floor: 0.65, kbs: { other: { name: "Other" } }, pages: {} };

function mount(getNeighbours = vi.fn(async () => file)) {
  render(
    <DataSourceProvider source={mockDataSource({ getNeighbours: getNeighbours as never })}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NeighbourCheck />
      </QueryClientProvider>
    </DataSourceProvider>,
  );
  return getNeighbours;
}

beforeEach(() => {
  localStorage.clear();
  useChatNeighbours.setState({ on: false, available: false });
});

describe("chat: include neighbour knowledge bases", () => {
  it("flag graph.all-kbs off: no box, nothing asked, nothing sent", () =>
    withFlag("graph.all-kbs", false, async () => {
      const ask = mount();
      await new Promise((r) => setTimeout(r, 30));
      expect(ask).not.toHaveBeenCalled();
      expect(screen.queryByTestId("chat-neighbours")).toBeNull();
      useChatNeighbours.setState({ on: true });
      expect(neighboursRequest()).toEqual({});
    }));

  it("flag on: the box shows when other knowledge bases are near, and a ticked box rides on unscoped requests only", () =>
    withFlag("graph.all-kbs", true, async () => {
      mount();
      await userEvent.click(await screen.findByTestId("chat-neighbours"));
      await waitFor(() => expect(neighboursRequest()).toEqual({ neighbours: true }));
      expect(neighboursRequest("scope-1")).toEqual({});
    }));
});
