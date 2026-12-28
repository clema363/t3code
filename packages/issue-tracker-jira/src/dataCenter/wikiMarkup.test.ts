import { describe, expect, it } from "vite-plus/test";

import { adfToMarkdown, hasUnwritableContent, markdownToAdf } from "../server/adf.ts";
import { adfToWiki, editableWikiToAdf, wikiToAdf } from "./wikiMarkup.ts";

const read = (wiki: string) => adfToMarkdown(wikiToAdf(wiki));
const write = (markdown: string) => adfToWiki(markdownToAdf(markdown));

describe("wiki markup", () => {
  it.each([
    ["h2. Contexte\n\nEn tant que *client*", "## Contexte\n\nEn tant que **client**"],
    ["* un\n** deux\n# trois", "- un\n  - deux\n\n1. trois"],
    ["{code:java}\nint a_b = 1;\n{code}", "```java\nint a_b = 1;\n```"],
    ["||A||B||\n|1|2|", "| A | B |\n| --- | --- |\n| 1 | 2 |"],
    ["[le site|https://a.test/x_y_z]", "[le site](https://a.test/x_y_z)"],
    ["{{npm run}} puis -vieux-", "`npm run` puis ~~vieux~~"],
    // As Jira's visual editor writes code.
    ["{{{}a.b(){}}}", "`a.b()`"],
    ["e-mail, 2-3 et snake_case_name", "e-mail, 2-3 et snake_case_name"],
  ])("reads %j and writes it back", (wiki, markdown) => {
    expect(read(wiki)).toBe(markdown);
    expect(read(write(markdown))).toBe(markdown);
    expect(hasUnwritableContent(editableWikiToAdf(wiki))).toBe(false);
  });

  it.each([
    "Voir [~jdupont]",
    "!capture.png|thumbnail!",
    "{color:red}Urgent{color}",
    "{panel:title=Note}\nTexte\n{panel}",
    "{toc}",
    "{code:title=A.java|borderStyle=solid}\nx\n{code}",
    "|ligne|sans en-tête|",
  ])("refuses to rewrite %j, which markdown cannot hold", (wiki) => {
    expect(hasUnwritableContent(editableWikiToAdf(wiki))).toBe(true);
  });

  it("keeps literal characters from turning into markup", () => {
    const markdown = "Prix : 5 \\* 3, {code} et \\[x\\], C:\\\\temp, a | b";
    expect(read(write(markdown))).toBe(read(write(read(write(markdown)))));
    expect(write("un \\*mot\\* et {code}")).toBe("un \\*mot* et \\{code}");
  });
});
