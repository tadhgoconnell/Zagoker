import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MedalBadge, MedalsProvider } from "./medal";

const render = (username: string, medalists = ["mat", "mark", "marksdaddy"]) =>
  renderToStaticMarkup(
    <MedalsProvider medalists={medalists}>
      <MedalBadge username={username} />
    </MedalsProvider>,
  );

describe("leaderboard medals", () => {
  it("gives the top three gold, silver and bronze, matching names in any case", () => {
    expect(render("Mat")).toContain('aria-label="Gold medal: most chips"');
    expect(render("MARK")).toContain('aria-label="Silver medal: 2nd most chips"');
    expect(render("marksDaddy")).toContain('aria-label="Bronze medal: 3rd most chips"');
  });

  it("gives everyone else nothing, and nobody anything before the list is known", () => {
    expect(render("Joe")).toBe("");
    expect(render("Mat", [])).toBe("");
  });
});
