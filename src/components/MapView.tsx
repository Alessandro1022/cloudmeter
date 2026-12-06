"use client";

import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { GRID_CELLS, gridGeoJSON } from "@/lib/grid";

export type { ColorStop } from "@/lib/variables";
import type { ColorStop } from "@/lib/variables";

type Props = {
  values?: Record<number, number | null | undefined>;
  stops?: ColorStop[];
  /** Celler som markeras, t.ex. målområde och kontrollområde. */
  highlight?: { ids: number[]; color: string }[];
  selectedId?: number | null;
  /** Vindpilar per cell: riktning varifrån vinden blåser (grader) och hastighet (m/s). */
  arrows?: { id: number; dir: number; speed: number }[];
  onCellClick?: (id: number) => void;
  className?: string;
};

const BASEMAP: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-bidragsgivare',
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.6, "raster-opacity": 0.85 } }],
};

function fillColor(stops: ColorStop[]): ExpressionSpecification {
  const flat = stops.flatMap(([v, c]) => [v, c]);
  return [
    "case",
    ["==", ["get", "value"], null],
    "rgba(0,0,0,0)",
    ["interpolate", ["linear"], ["get", "value"], ...flat],
  ] as unknown as ExpressionSpecification;
}

function arrowImage(): ImageData {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.strokeStyle = "#0f172a";
  ctx.fillStyle = "#0f172a";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(16, 29);
  ctx.lineTo(16, 9);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(16, 2);
  ctx.lineTo(9, 13);
  ctx.lineTo(23, 13);
  ctx.closePath();
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

function arrowGeoJSON(arrows: { id: number; dir: number; speed: number }[]) {
  const byId = new Map(GRID_CELLS.map((c) => [c.id, c]));
  return {
    type: "FeatureCollection" as const,
    features: arrows.flatMap((a) => {
      const c = byId.get(a.id);
      if (!c) return [];
      return [
        {
          type: "Feature" as const,
          properties: { rot: (a.dir + 180) % 360, speed: a.speed },
          geometry: { type: "Point" as const, coordinates: [c.lon, c.lat] },
        },
      ];
    }),
  };
}

export default function MapView({ values = {}, stops = [[0, "#eef"], [1, "#00f"]], highlight = [], selectedId = null, arrows = [], onCellClick, className }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const clickRef = useRef(onCellClick);
  clickRef.current = onCellClick;

  useEffect(() => {
    if (!container.current || map.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: BASEMAP,
      center: [46.2, 5.5],
      zoom: 4.6,
      attributionControl: { compact: true },
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    m.on("load", () => {
      m.addSource("grid", { type: "geojson", data: gridGeoJSON(), promoteId: "id" });
      m.addSource("somalia", { type: "geojson", data: "/somalia.geojson" });
      m.addLayer({ id: "grid-fill", type: "fill", source: "grid", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.65 } });
      m.addLayer({ id: "grid-line", type: "line", source: "grid", paint: { "line-color": "#64748b", "line-width": 0.6, "line-opacity": 0.6 } });
      m.addLayer({ id: "somalia-line", type: "line", source: "somalia", paint: { "line-color": "#0f172a", "line-width": 2 } });
      m.addLayer({ id: "grid-highlight-fill", type: "fill", source: "grid", paint: { "fill-color": "rgba(0,0,0,0)", "fill-opacity": 0.35 } });
      m.addLayer({ id: "grid-highlight", type: "line", source: "grid", paint: { "line-color": "rgba(0,0,0,0)", "line-width": 2.5 } });
      m.addImage("wind-arrow", arrowImage(), { pixelRatio: 2 });
      m.addSource("arrows", { type: "geojson", data: arrowGeoJSON([]) });
      m.addLayer({
        id: "arrows",
        type: "symbol",
        source: "arrows",
        layout: {
          "icon-image": "wind-arrow",
          "icon-rotate": ["get", "rot"],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-size": ["interpolate", ["linear"], ["get", "speed"], 0, 0.5, 5, 0.8, 15, 1.3, 25, 1.6],
        },
        paint: { "icon-opacity": 0.75 },
      });
      m.addLayer({
        id: "grid-selected",
        type: "line",
        source: "grid",
        filter: ["==", ["get", "id"], -1],
        paint: { "line-color": "#111827", "line-width": 3 },
      });
      m.on("click", "grid-fill", (e: MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === "number") clickRef.current?.(id);
      });
      m.on("mouseenter", "grid-fill", () => (m.getCanvas().style.cursor = "pointer"));
      m.on("mouseleave", "grid-fill", () => (m.getCanvas().style.cursor = ""));
      setReady(true);
    });
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      setReady(false);
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    {
      (m.getSource("grid") as GeoJSONSource | undefined)?.setData(gridGeoJSON(values));
      m.setPaintProperty("grid-fill", "fill-color", fillColor(stops));
      if (highlight.length > 0) {
        const match: unknown[] = ["match", ["get", "id"]];
        const seen = new Set<number>();
        for (const h of highlight) {
          const ids = h.ids.filter((id) => !seen.has(id));
          ids.forEach((id) => seen.add(id));
          if (ids.length > 0) match.push(ids, h.color);
        }
        match.push("rgba(0,0,0,0)");
        const expr = (match.length > 3 ? match : "rgba(0,0,0,0)") as ExpressionSpecification;
        m.setPaintProperty("grid-highlight", "line-color", expr);
        m.setPaintProperty("grid-highlight-fill", "fill-color", expr);
      } else {
        m.setPaintProperty("grid-highlight", "line-color", "rgba(0,0,0,0)");
        m.setPaintProperty("grid-highlight-fill", "fill-color", "rgba(0,0,0,0)");
      }
      m.setFilter("grid-selected", ["==", ["get", "id"], selectedId ?? -1]);
      (m.getSource("arrows") as GeoJSONSource | undefined)?.setData(arrowGeoJSON(arrows));
    }
  }, [ready, values, stops, highlight, selectedId, arrows]);

  return <div ref={container} className={className ?? "h-[60vh] w-full rounded-lg overflow-hidden"} />;
}
