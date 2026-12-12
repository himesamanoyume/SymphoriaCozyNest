import { mkdir, writeFile } from "node:fs/promises";

const base = "https://promilia.wiki";
const icons = {
  "1": "/media/pet-labels/tex_icon_hometalentitem_type_fire.png",
  "2": "/media/pet-labels/tex_icon_hometalentitem_type_handmade.png",
  "3": "/media/pet-labels/tex_icon_hometalentitem_type_wood.png",
  "4": "/media/pet-labels/tex_icon_hometalentitem_type_element.png",
  "5": "/media/pet-labels/tex_icon_hometalentitem_type_plant.png",
  "6": "/media/pet-labels/tex_icon_hometalentitem_type_water.png",
  "7": "/media/pet-labels/tex_icon_hometalentitem_type_mine.png",
  "9": "/media/pet-labels/tex_icon_hometalentitem_type_care.png",
  "11": "/api/media/v1/3de600b0b5645662c5464427bbafb5b2ce64a897c10711565ead47323c61c1f5",
};

const outDir = new URL("../public/data/media/labor/", import.meta.url);
await mkdir(outDir, { recursive: true });
for (const [id, path] of Object.entries(icons)) {
  const response = await fetch(base + path, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`${id}: HTTP ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  await writeFile(new URL(`${id}.png`, outDir), buffer);
  console.log(id, buffer.length);
}
