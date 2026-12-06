"use client";

import dynamic from "next/dynamic";

const MapView = dynamic(() => import("./MapView"), { ssr: false });

export default function PairMap({ target, control }: { target: number[]; control: number[] }) {
  return (
    <MapView
      className="h-64 w-full overflow-hidden rounded-lg"
      highlight={[{ ids: target, color: "#dc2626" }, { ids: control, color: "#2563eb" }]}
    />
  );
}
