import { readFileSync } from "node:fs";
import { describe, it } from "vitest";
import { buildSegments, mergeSegments, type HeroSegmentBundle } from "../src/logic/heroSegments";
import { parseSkill } from "../src/logic/skills";

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, "utf8"));
const skills = read("hero-skills");
const bundle: HeroSegmentBundle = {
  local: read("hero-damage-local"),
  names: read("hero-element-names"),
  tree: read("hero-skill-tree"),
  attrs: read("hero-element-attrs"),
};

describe("probe summon", () => {
  it("西芙莉雅", () => {
    const hero = skills["107001"];
    for (const id of ["10700101", "10700112"]) {
      const skill = hero.skills.find((s: { id: string }) => s.id === id);
      const level = skill.levels[skill.levels.length - 1];
      const text = parseSkill(skill, level.description, level.level);
      const segments = buildSegments("107001", id, level.level, text, bundle, hero.name);
      const merged = mergeSegments(text, segments, bundle.attrs);
      console.log(`== ${skill.title}`);
      for (const d of merged) console.log(`  ${d.reference ? "[ref]" : d.native ? "local" : "text "} ${d.name} ${d.ratio}% x${d.hits}`);
    }
  }, 60000);
});
