import grid from "./grid.json";

export type GridCell = { id: number; lat: number; lon: number; land_frac: number };

export const isLand = (c: GridCell) => c.land_frac >= 0.3;

export const GRID_SIZE: number = grid.size_deg;
export const GRID_CELLS: GridCell[] = grid.cells;

/** GeoJSON-polygoner för rutnätet, med valfria värden per cell. */
export function gridGeoJSON(values: Record<number, number | null | undefined> = {}) {
  const h = GRID_SIZE / 2;
  return {
    type: "FeatureCollection" as const,
    features: GRID_CELLS.map((c) => ({
      type: "Feature" as const,
      id: c.id,
      properties: { id: c.id, value: values[c.id] ?? null },
      geometry: {
        type: "Polygon" as const,
        coordinates: [
          [
            [c.lon - h, c.lat - h],
            [c.lon + h, c.lat - h],
            [c.lon + h, c.lat + h],
            [c.lon - h, c.lat + h],
            [c.lon - h, c.lat - h],
          ],
        ],
      },
    })),
  };
}

export function cellLabel(id: number) {
  const c = GRID_CELLS.find((x) => x.id === id);
  if (!c) return `Cell ${id}`;
  const ns = c.lat >= 0 ? "N" : "S";
  return `Cell ${id} (${Math.abs(c.lat).toFixed(2)}°${ns}, ${c.lon.toFixed(2)}°Ö)`;
}
