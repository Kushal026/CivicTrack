import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import type { Database } from "@/integrations/supabase/types";
import { EmptyState } from "@/components/StateFeedback";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MapPin } from "lucide-react";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];

interface HotspotMapProps {
  issues: IssueRow[];
}

const HotspotMap = ({ issues }: HotspotMapProps) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const envToken = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;
  const [token, setToken] = useState<string>(
    () => localStorage.getItem("mapboxToken") || envToken || ""
  );
  const [tokenInput, setTokenInput] = useState("");

  const validIssues = issues.filter(
    (i) =>
      Number.isFinite(i.latitude) &&
      Number.isFinite(i.longitude) &&
      i.latitude >= -90 &&
      i.latitude <= 90 &&
      i.longitude >= -180 &&
      i.longitude <= 180
  );

  useEffect(() => {
    if (!token || !mapContainer.current || validIssues.length === 0) return;

    mapboxgl.accessToken = token;
    const center: [number, number] = [validIssues[0].longitude, validIssues[0].latitude];

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/light-v11",
      center,
      zoom: 11,
    });

    map.addControl(new mapboxgl.NavigationControl(), "top-right");

    map.on("load", () => {
      const geojson: GeoJSON.FeatureCollection = {
        type: "FeatureCollection",
        features: validIssues.map((i) => ({
          type: "Feature",
          properties: {
            id: i.id,
            code: i.complaint_code,
            title: i.title,
            weight: Math.max(1, i.priority_score / 25),
          },
          geometry: {
            type: "Point",
            coordinates: [i.longitude, i.latitude],
          },
        })),
      };

      map.addSource("hotspots", { type: "geojson", data: geojson });

      map.addLayer({
        id: "complaints-heat",
        type: "heatmap",
        source: "hotspots",
        paint: {
          "heatmap-weight": ["get", "weight"],
          "heatmap-intensity": 1.2,
          "heatmap-radius": 28,
          "heatmap-opacity": 0.75,
        },
      });

      map.addLayer({
        id: "complaints-point",
        type: "circle",
        source: "hotspots",
        paint: {
          "circle-radius": 5,
          "circle-color": "#1D63DC",
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ffffff",
        },
      });

      if (validIssues.length > 1) {
        const bounds = new mapboxgl.LngLatBounds();
        validIssues.forEach((i) => bounds.extend([i.longitude, i.latitude]));
        map.fitBounds(bounds, { padding: 48, maxZoom: 14 });
      }
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [token, issues]);

  if (validIssues.length === 0) {
    return (
      <EmptyState
        title="No geographic data"
        description="No complaints with valid coordinates match the current filters."
      />
    );
  }

  if (!token) {
    return (
      <div className="rounded-lg border bg-muted/30 p-6 space-y-3">
        <div className="flex items-start gap-2.5 text-sm">
          <MapPin className="h-5 w-5 text-primary shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-foreground">Enable Geographic Hotspot Map</p>
            <p className="text-xs text-muted-foreground">
              Enter your Mapbox public token to render complaint density heatmaps for {validIssues.length} matching records.
            </p>
          </div>
        </div>
        <div className="flex gap-2 max-w-md">
          <Input
            placeholder="pk.eyJ1Ijo..."
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            aria-label="Mapbox public token"
          />
          <Button
            type="button"
            disabled={!tokenInput.trim()}
            onClick={() => {
              const trimmed = tokenInput.trim();
              localStorage.setItem("mapboxToken", trimmed);
              setToken(trimmed);
            }}
          >
            Load Heatmap
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={mapContainer}
      className="w-full h-80 rounded-lg border overflow-hidden"
      aria-label="Geographic complaint hotspots map"
    />
  );
};

export default HotspotMap;
