import { useEffect, useState, useRef } from "react";
import type { User } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { MapPin } from "lucide-react";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];

const MapView = () => {
  const [user, setUser] = useState<User | null>(null);
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [mapboxToken, setMapboxToken] = useState("");
  const [tokenSubmitted, setTokenSubmitted] = useState(false);

  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);

  const { toast } = useToast();

  // Restore map position
  const savedLng = localStorage.getItem("mapLng");
  const savedLat = localStorage.getItem("mapLat");
  const savedZoom = localStorage.getItem("mapZoom");

  const initialPosition: [number, number] = [
    savedLng ? parseFloat(savedLng) : 72.8777,
    savedLat ? parseFloat(savedLat) : 19.076,
  ];

  const initialZoom = savedZoom ? parseFloat(savedZoom) : 12;

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });

    const { data: { subscription } } =
      supabase.auth.onAuthStateChange((_event, session) => {
        setUser(session?.user ?? null);
      });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    fetchIssues();
  }, []);

  const fetchIssues = async () => {
    const { data, error } = await supabase
      .from("issues")
      .select("*")
      .order("created_at", { ascending: false });

    if (!error && data) setIssues(data);
  };

  useEffect(() => {
    const storedToken = localStorage.getItem("mapboxToken");
    if (storedToken) {
      setMapboxToken(storedToken);
      mapboxgl.accessToken = storedToken;
      setTokenSubmitted(true);
    }
  }, []);

  useEffect(() => {
    if (!tokenSubmitted || !mapContainer.current || map.current) return;

    map.current = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/streets-v12",
      center:
        issues.length > 0 &&
        issues[0].latitude >= -90 &&
        issues[0].latitude <= 90 &&
        issues[0].longitude >= -180 &&
        issues[0].longitude <= 180
          ? [issues[0].longitude, issues[0].latitude]
          : initialPosition,
      zoom: initialZoom,
    });

    map.current.addControl(new mapboxgl.NavigationControl(), "top-right");

    map.current.on("moveend", () => {
      if (!map.current) return;
      const center = map.current.getCenter();
      localStorage.setItem("mapLng", center.lng.toString());
      localStorage.setItem("mapLat", center.lat.toString());
      localStorage.setItem("mapZoom", map.current.getZoom().toString());
    });
  }, [tokenSubmitted]);

  useEffect(() => {
    if (!map.current) return;

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    issues.forEach((issue) => {
      if (
        typeof issue.latitude !== "number" ||
        typeof issue.longitude !== "number" ||
        issue.latitude < -90 ||
        issue.latitude > 90 ||
        issue.longitude < -180 ||
        issue.longitude > 180
      ) {
        return;
      }

      const popupContent = document.createElement("div");
      popupContent.style.padding = "8px";
      popupContent.style.maxWidth = "220px";

      if (issue.image_url) {
        const img = document.createElement("img");
        img.src = issue.image_url;
        img.alt = issue.title || "Issue photo";
        img.style.width = "200px";
        img.style.height = "120px";
        img.style.objectFit = "cover";
        img.style.borderRadius = "8px";
        img.style.marginBottom = "6px";
        popupContent.appendChild(img);
      }

      const titleEl = document.createElement("h3");
      titleEl.textContent = issue.title;
      titleEl.style.fontWeight = "700";
      titleEl.style.color = "#0F2544";
      titleEl.style.marginBottom = "4px";
      popupContent.appendChild(titleEl);

      const descEl = document.createElement("p");
      descEl.textContent = issue.description;
      descEl.style.fontSize = "13px";
      descEl.style.color = "#475569";
      descEl.style.marginBottom = "6px";
      popupContent.appendChild(descEl);

      const votesEl = document.createElement("div");
      votesEl.textContent = `${issue.upvotes} upvotes · ${(issue.status ?? "submitted").replace("_", " ")}`;
      votesEl.style.fontSize = "12px";
      votesEl.style.fontWeight = "600";
      votesEl.style.color = "#1D63DC";
      votesEl.style.marginBottom = "6px";
      popupContent.appendChild(votesEl);

      const linkEl = document.createElement("a");
      linkEl.href = `/issues/${issue.id}`;
      linkEl.textContent = "View Timeline →";
      linkEl.style.fontSize = "12px";
      linkEl.style.fontWeight = "600";
      linkEl.style.color = "#0F2544";
      linkEl.style.textDecoration = "underline";
      popupContent.appendChild(linkEl);

      const popup = new mapboxgl.Popup({ offset: 25 }).setDOMContent(popupContent);

      const el = document.createElement("div");
      el.className = "marker";
      el.style.width = "28px";
      el.style.height = "28px";
      el.style.borderRadius = "50%";
      el.style.backgroundColor = "#1D63DC";
      el.style.border = "3px solid #FFFFFF";
      el.style.boxShadow = "0 2px 6px rgba(15, 37, 68, 0.35)";
      el.style.cursor = "pointer";

      const marker = new mapboxgl.Marker(el)
        .setLngLat([issue.longitude, issue.latitude])
        .setPopup(popup)
        .addTo(map.current!);

      markersRef.current.push(marker);
    });
  }, [issues]);

  if (!tokenSubmitted) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Navbar user={user} />
        <main className="flex-1 container mx-auto px-4 sm:px-6 py-16 flex items-center justify-center">
          <Card className="w-full max-w-md shadow-[var(--shadow-card)] border-t-4 border-t-primary">
            <CardHeader className="text-center">
              <div className="mx-auto h-12 w-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mb-2">
                <MapPin className="h-6 w-6" aria-hidden="true" />
              </div>
              <CardTitle>Configure Map View</CardTitle>
              <CardDescription>
                Enter your Mapbox public access token to view reported civic issues on the interactive map.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Input
                placeholder="pk.eyJ1Ijo..."
                value={mapboxToken}
                onChange={(e) => setMapboxToken(e.target.value)}
                aria-label="Mapbox public access token"
              />
              <Button
                className="w-full"
                disabled={!mapboxToken.trim()}
                onClick={() => {
                  const trimmed = mapboxToken.trim();
                  mapboxgl.accessToken = trimmed;
                  localStorage.setItem("mapboxToken", trimmed);
                  setTokenSubmitted(true);
                  toast({
                    title: "Map configured",
                    description: "Your Mapbox token has been saved for future visits.",
                  });
                }}
              >
                Load Map
              </Button>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />
      <main className="flex-1 h-[calc(100vh-65px)]">
        <div ref={mapContainer} className="w-full h-full" aria-label="CivicTrack issue map" />
      </main>
    </div>
  );
};

export default MapView;
