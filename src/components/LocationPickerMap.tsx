import { useEffect, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { MapPin } from "lucide-react";

interface LocationPickerMapProps {
  latitude: string;
  longitude: string;
  onSelectLocation: (lat: number, lng: number) => void;
}

const DEFAULT_CENTER: [number, number] = [72.8777, 19.076];

const LocationPickerMap = ({
  latitude,
  longitude,
  onSelectLocation,
}: LocationPickerMapProps) => {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);

  const envToken = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;
  const [token, setToken] = useState<string>(
    () => localStorage.getItem("mapboxToken") || envToken || ""
  );
  const [tokenInput, setTokenInput] = useState("");

  useEffect(() => {
    if (!token || !mapContainer.current || mapRef.current) return;

    mapboxgl.accessToken = token;
    const parsedLat = Number(latitude);
    const parsedLng = Number(longitude);
    const hasValidCoords =
      latitude !== "" &&
      longitude !== "" &&
      Number.isFinite(parsedLat) &&
      Number.isFinite(parsedLng) &&
      parsedLat >= -90 &&
      parsedLat <= 90 &&
      parsedLng >= -180 &&
      parsedLng <= 180;

    const center: [number, number] = hasValidCoords
      ? [parsedLng, parsedLat]
      : DEFAULT_CENTER;

    const map = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/streets-v12",
      center,
      zoom: hasValidCoords ? 15 : 12,
    });

    map.addControl(new mapboxgl.NavigationControl(), "top-right");

    const placeMarker = (lng: number, lat: number) => {
      if (!markerRef.current) {
        markerRef.current = new mapboxgl.Marker({
          color: "#1D63DC",
          draggable: true,
        })
          .setLngLat([lng, lat])
          .addTo(map);

        markerRef.current.on("dragend", () => {
          const pos = markerRef.current?.getLngLat();
          if (pos) {
            onSelectLocation(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
          }
        });
      } else {
        markerRef.current.setLngLat([lng, lat]);
      }
    };

    if (hasValidCoords) {
      placeMarker(parsedLng, parsedLat);
    }

    map.on("click", (e) => {
      const lat = Number(e.lngLat.lat.toFixed(6));
      const lng = Number(e.lngLat.lng.toFixed(6));
      placeMarker(lng, lat);
      onSelectLocation(lat, lng);
    });

    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [token]);

  // Sync marker when coordinates change via GPS button or manual input
  useEffect(() => {
    if (!mapRef.current) return;
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (
      latitude !== "" &&
      longitude !== "" &&
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180
    ) {
      if (!markerRef.current) {
        markerRef.current = new mapboxgl.Marker({
          color: "#1D63DC",
          draggable: true,
        })
          .setLngLat([lng, lat])
          .addTo(mapRef.current);

        markerRef.current.on("dragend", () => {
          const pos = markerRef.current?.getLngLat();
          if (pos) {
            onSelectLocation(Number(pos.lat.toFixed(6)), Number(pos.lng.toFixed(6)));
          }
        });
      } else {
        markerRef.current.setLngLat([lng, lat]);
      }
      mapRef.current.flyTo({ center: [lng, lat], zoom: 15, essential: true });
    }
  }, [latitude, longitude]);

  if (!token) {
    return (
      <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
        <div className="flex items-start gap-2.5 text-sm">
          <MapPin className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-foreground">Interactive Map Picker</p>
            <p className="text-xs text-muted-foreground">
              Enter a Mapbox public token to click &amp; pin the issue location on the map, or use GPS / manual coordinates below.
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          <Input
            placeholder="pk.eyJ1Ijo..."
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            aria-label="Mapbox public token"
          />
          <Button
            type="button"
            variant="outline"
            disabled={!tokenInput.trim()}
            onClick={() => {
              const trimmed = tokenInput.trim();
              localStorage.setItem("mapboxToken", trimmed);
              setToken(trimmed);
            }}
          >
            Enable Map
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <div
        ref={mapContainer}
        className="w-full h-64 rounded-lg border overflow-hidden"
        aria-label="Click on the map to select issue location"
      />
      <p className="text-xs text-muted-foreground">
        Click anywhere on the map or drag the pin to set exact coordinates.
      </p>
    </div>
  );
};

export default LocationPickerMap;
