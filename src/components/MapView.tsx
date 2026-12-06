"use client";

import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { gridGeoJSON } from "@/lib/grid";

export type ColorStop = [number, string];

type Props = {
  values?: Record<number, number | null | undefined>;
  stops?: ColorStop[];
  /** Celler som markeras, t.ex. målområde och kontrollområde. */
  highlight?: { ids: number[]; color: string }[];
  selectedId?: number | null;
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

export default function MapView({ values = {}, stops = [[0, "#eef"], [1, "#00f"]], highlight = [], selectedId = null, onCellClick, className }: Props) {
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
      m.addLayer({ id: "grid-highlight", type: "line", source: "grid", paint: { "line-color": "rgba(0,0,0,0)", "line-width": 2.5 } });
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
        m.setPaintProperty("grid-highlight", "line-color", (match.length > 3 ? match : "rgba(0,0,0,0)") as ExpressionSpecification);
      } else {
        m.setPaintProperty("grid-highlight", "line-color", "rgba(0,0,0,0)");
      }
      m.setFilter("grid-selected", ["==", ["get", "id"], selectedId ?? -1]);
    }
  }, [ready, values, stops, highlight, selectedId]);

  return <div ref={container} className={className ?? "h-[60vh] w-full rounded-lg overflow-hidden"} />;
}
