import { useEffect, useState, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

// Default placeholder token
mapboxgl.accessToken = "pk.eyJ1IjoidXJiYW5leWUiLCJhIjoiY2x0ZXh0In0.demo";

const MapView = () => {
  const [user, setUser] = useState<any>(null);
  const [issues, setIssues] = useState<any[]>([]);
  const [mapboxToken, setMapboxToken] = useState("");
  const [tokenSubmitted, setTokenSubmitted] = useState(false);

  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);

  // ✅ Marker reference (CRITICAL FIX)
  const markersRef = useRef<mapboxgl.Marker[]>([]);

  const { toast } = useToast();

  // 🧠 Restore map position
  const savedLng = localStorage.getItem("mapLng");
  const savedLat = localStorage.getItem("mapLat");
  const savedZoom = localStorage.getItem("mapZoom");

  const initialPosition: [number, number] = [
    savedLng ? parseFloat(savedLng) : 72.8777, // Mumbai lng
    savedLat ? parseFloat(savedLat) : 19.0760, // Mumbai lat
  ];

  const initialZoom = savedZoom ? parseFloat(savedZoom) : 12;

  // 🔹 Auth listener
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

  // 🔹 Fetch issues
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

  // 🔹 Load stored token
  useEffect(() => {
    const storedToken = localStorage.getItem("mapboxToken");
    if (storedToken) {
      setMapboxToken(storedToken);
      mapboxgl.accessToken = storedToken;
      setTokenSubmitted(true);
    }
  }, []);

  // 🔹 Initialize map ONCE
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

    // 🧠 Persist position
    map.current.on("moveend", () => {
      if (!map.current) return;
      const center = map.current.getCenter();
      localStorage.setItem("mapLng", center.lng.toString());
      localStorage.setItem("mapLat", center.lat.toString());
      localStorage.setItem("mapZoom", map.current.getZoom().toString());
    });
  }, [tokenSubmitted]);

  // 📍 Add / update markers (ONLY PLACE WHERE MARKERS EXIST)
  useEffect(() => {
    if (!map.current) return;

    // 🧹 Remove old markers correctly
    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    issues.forEach((issue) => {
      // 🔐 Coordinate validation
      if (
        typeof issue.latitude !== "number" ||
        typeof issue.longitude !== "number" ||
        issue.latitude < -90 ||
        issue.latitude > 90 ||
        issue.longitude < -180 ||
        issue.longitude > 180
      ) {
        console.warn("Invalid coordinates:", issue);
        return;
      }

      const popup = new mapboxgl.Popup({ offset: 25 }).setHTML(`
        <div style="padding:8px;">
          ${
            issue.image_url
              ? `<img src="${issue.image_url}" style="width:200px;height:120px;object-fit:cover;border-radius:8px;margin-bottom:6px;" />`
              : ""
          }
          <h3 style="font-weight:bold;">${issue.title}</h3>
          <p style="font-size:14px;color:#555;">${issue.description}</p>
          <span style="font-size:12px;">👍 ${issue.upvotes} upvotes</span>
        </div>
      `);

      const el = document.createElement("div");
      el.className = "marker";
      el.style.width = "30px";
      el.style.height = "30px";
      el.style.borderRadius = "50%";
      el.style.backgroundColor = "#00bcd4";
      el.style.border = "3px solid white";
      el.style.boxShadow = "0 2px 4px rgba(0,0,0,0.3)";
      el.style.cursor = "pointer";

      const marker = new mapboxgl.Marker(el)
        .setLngLat([issue.longitude, issue.latitude])
        .setPopup(popup)
        .addTo(map.current!);

      markersRef.current.push(marker);
    });
  }, [issues]);

  // 🔑 Token screen
  if (!tokenSubmitted) {
    return (
      <div className="min-h-screen bg-background">
        <Navbar user={user} />
        <div className="container mx-auto px-4 py-16">
          <div className="max-w-md mx-auto text-center space-y-4">
            <h2 className="text-2xl font-bold">Enter Mapbox Token</h2>
            <Input
              placeholder="pk.eyJ1Ijo..."
              value={mapboxToken}
              onChange={(e) => setMapboxToken(e.target.value)}
            />
            <Button
              className="w-full"
              onClick={() => {
                mapboxgl.accessToken = mapboxToken;
                localStorage.setItem("mapboxToken", mapboxToken);
                setTokenSubmitted(true);
                toast({
                  title: "Token saved",
                  description: "Map will load automatically next time",
                });
              }}
            >
              Load Map
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Navbar user={user} />
      <div className="h-[calc(100vh-73px)]">
        <div ref={mapContainer} className="w-full h-full" />
      </div>
    </div>
  );
};

export default MapView;
