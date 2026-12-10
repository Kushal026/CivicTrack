import { useState, useEffect } from "react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { issueTypes } from "@/data/issueTypes";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import LocationPickerMap from "@/components/LocationPickerMap";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { buildUserStoragePath, validateImageFile, validateIssueInput } from "@/lib/validation";
import { findPotentialDuplicates, DuplicateMatch } from "@/lib/duplicateDetection";
import {
  SAFETY_IMPACT_OPTIONS,
  SEVERITY_OPTIONS,
  AFFECTED_SCALE_OPTIONS,
  LOCATION_IMPORTANCE_OPTIONS,
  calculateRulePriority,
  SafetyImpact,
  SeverityLevel,
  AffectedScale,
  LocationImportance,
} from "@/lib/prioritization";
import { PriorityBadge, StatusBadge } from "@/components/StatusBadge";
import { AlertTriangle, Upload, MapPin, Loader2 } from "lucide-react";

const PUBLIC_REPORTER_ID = "00000000-0000-0000-0000-000000000001";

const ReportIssue = () => {
  const { user } = useAuth();
  const location = useLocation();
  const navState = (location.state as {
    prefillTitle?: string;
    prefillDescription?: string;
    issueTypeId?: string;
  } | null) ?? null;

  const [title, setTitle] = useState(navState?.prefillTitle ?? "");
  const [issueType, setIssueType] = useState(navState?.issueTypeId ?? "potholes-road-damage");
  const [description, setDescription] = useState(navState?.prefillDescription ?? "");
  const [safetyImpact, setSafetyImpact] = useState<SafetyImpact>("moderate");
  const [severityLevel, setSeverityLevel] = useState<SeverityLevel>("moderate");
  const [affectedScale, setAffectedScale] = useState<AffectedScale>("neighborhood");
  const [locationImportance, setLocationImportance] = useState<LocationImportance>("residential");
  const [locationAddress, setLocationAddress] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string>("");
  const [potentialDuplicates, setPotentialDuplicates] = useState<DuplicateMatch[]>([]);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    if (navState?.issueTypeId) {
      setIssueType(navState.issueTypeId);
    }
  }, [navState?.issueTypeId]);

  const getCurrentLocation = () => {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          setLatitude(position.coords.latitude.toFixed(6));
          setLongitude(position.coords.longitude.toFixed(6));
          toast({
            title: "Location detected",
            description: "Your current location has been set.",
          });
        },
        () => {
          toast({
            title: "Location error",
            description: "Could not get your location. Please enter coordinates or pick on the map.",
            variant: "destructive",
          });
        }
      );
    }
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const fileError = validateImageFile(file);
    if (fileError) {
      toast({
        title: "Invalid image",
        description: fileError,
        variant: "destructive",
      });
      e.target.value = "";
      return;
    }

    setImage(file);
    const reader = new FileReader();
    reader.onloadend = () => {
      setImagePreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const submitComplaintRecord = async (matchesToLog: DuplicateMatch[] = []) => {
    const actorId = user?.id ?? PUBLIC_REPORTER_ID;
    const storageFolder = user?.id ?? "public";
    setLoading(true);

    try {
      let imageUrl = null;

      if (image) {
        const filePath = buildUserStoragePath(storageFolder, image.name, "issue");
        const { error: uploadError } = await supabase.storage
          .from("issue-images")
          .upload(filePath, image);

        if (uploadError) throw uploadError;

        const { data: { publicUrl } } = supabase.storage
          .from("issue-images")
          .getPublicUrl(filePath);

        imageUrl = publicUrl;
      }

      const { data: inserted, error: insertError } = await supabase
        .from("issues")
        .insert({
          title: title.trim(),
          description: description.trim(),
          issue_type: issueType,
          safety_impact: safetyImpact,
          severity_level: severityLevel,
          affected_scale: affectedScale,
          location_importance: locationImportance,
          location_address: locationAddress.trim() || null,
          latitude: parseFloat(latitude),
          longitude: parseFloat(longitude),
          image_url: imageUrl,
          created_by: actorId,
        })
        .select("id, complaint_code")
        .single();

      if (insertError) throw insertError;

      // Record potential duplicate suggestions for admin review (never auto-merged)
      if (matchesToLog.length > 0) {
        await supabase.from("duplicate_candidates").insert(
          matchesToLog.map((m) => ({
            primary_issue_id: m.issue.id,
            duplicate_issue_id: inserted.id,
            similarity_score: m.score,
            distance_meters: m.distanceMeters,
            match_reasons: m.reasons,
            status: "pending",
          }))
        );
      }

      toast({
        title: `Complaint ${inserted.complaint_code} submitted`,
        description: "Your civic issue has been logged and entered into the review queue.",
      });

      navigate(`/issues/${inserted.id}`);
    } catch (error: unknown) {
      const msg =
        error instanceof Error
          ? error.message
          : typeof error === "object" && error !== null && "message" in error
          ? String((error as { message: unknown }).message)
          : "Failed to submit complaint.";
      toast({
        title: "Submission error",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const validationError = validateIssueInput({ title, description, latitude, longitude });
    if (validationError) {
      toast({
        title: "Validation error",
        description: validationError,
        variant: "destructive",
      });
      return;
    }

    // Check for potential duplicates against existing open complaints first
    setCheckingDuplicates(true);
    const { data: openIssues } = await supabase
      .from("issues")
      .select("*")
      .eq("is_duplicate", false)
      .not("status", "in", '("closed","rejected")')
      .order("created_at", { ascending: false })
      .limit(200);

    const matches = findPotentialDuplicates(
      {
        title: title.trim(),
        description: description.trim(),
        issue_type: issueType,
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        hasImage: Boolean(image),
      },
      openIssues ?? []
    );
    setCheckingDuplicates(false);

    if (matches.length > 0) {
      setPotentialDuplicates(matches);
      return;
    }

    await submitComplaintRecord([]);
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10">
        <div className="max-w-2xl mx-auto">
          <div className="mb-6">
            <h1 className="text-3xl font-bold text-foreground">Report a Civic Issue</h1>
            <p className="text-muted-foreground mt-1">
              Submit category, location, and photo evidence to generate a tracked complaint ID.
            </p>
          </div>

          <Card className="shadow-[var(--shadow-card)] border-t-4 border-t-primary">
            <CardHeader>
              <CardTitle>Complaint Details</CardTitle>
              <CardDescription>
                Every submission receives a unique CivicTrack complaint ID for end-to-end tracking.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="space-y-2">
                  <Label htmlFor="issue-category">Issue Category</Label>
                  <Select value={issueType} onValueChange={setIssueType}>
                    <SelectTrigger id="issue-category">
                      <SelectValue placeholder="Select an issue category" />
                    </SelectTrigger>
                    <SelectContent>
                      {issueTypes.map((type) => (
                        <SelectItem key={type.id} value={type.id}>
                          {type.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="title">Complaint Title</Label>
                  <Input
                    id="title"
                    placeholder="e.g., Large pothole on Main Street"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    minLength={3}
                    maxLength={200}
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="description">Detailed Description</Label>
                  <Textarea
                    id="description"
                    placeholder="Describe the issue, severity, and nearby landmarks (min 10 characters)..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    minLength={10}
                    maxLength={4000}
                    required
                    rows={4}
                  />
                </div>

                {/* Rule-Based Priority Factors */}
                <div className="rounded-lg border bg-muted/25 p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-foreground">
                        Impact &amp; Urgency Assessment
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Used by CivicTrack&apos;s rule-based engine to calculate priority &amp; SLA target.
                      </p>
                    </div>
                    {(() => {
                      const preview = calculateRulePriority({
                        safety_impact: safetyImpact,
                        severity_level: severityLevel,
                        affected_scale: affectedScale,
                        location_importance: locationImportance,
                      });
                      return (
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono font-semibold text-muted-foreground">
                            Score: {preview.score}/100
                          </span>
                          <PriorityBadge priority={preview.priority} />
                        </div>
                      );
                    })()}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="safety-impact" className="text-xs">Safety Impact</Label>
                      <Select
                        value={safetyImpact}
                        onValueChange={(v: SafetyImpact) => setSafetyImpact(v)}
                      >
                        <SelectTrigger id="safety-impact">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SAFETY_IMPACT_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="severity-level" className="text-xs">Issue Severity</Label>
                      <Select
                        value={severityLevel}
                        onValueChange={(v: SeverityLevel) => setSeverityLevel(v)}
                      >
                        <SelectTrigger id="severity-level">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SEVERITY_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="affected-scale" className="text-xs">People Affected</Label>
                      <Select
                        value={affectedScale}
                        onValueChange={(v: AffectedScale) => setAffectedScale(v)}
                      >
                        <SelectTrigger id="affected-scale">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {AFFECTED_SCALE_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="location-importance" className="text-xs">Public Location Importance</Label>
                      <Select
                        value={locationImportance}
                        onValueChange={(v: LocationImportance) => setLocationImportance(v)}
                      >
                        <SelectTrigger id="location-importance">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {LOCATION_IMPORTANCE_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="image">Upload Photograph (Optional, max 5 MB)</Label>
                  <div className="border-2 border-dashed border-border rounded-lg p-6 text-center hover:border-primary/70 transition-colors bg-muted/20">
                    <input
                      id="image"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleImageChange}
                      className="hidden"
                    />
                    <label htmlFor="image" className="cursor-pointer block">
                      {imagePreview ? (
                        <img
                          src={imagePreview}
                          alt="Selected issue preview"
                          className="max-h-64 mx-auto rounded-lg object-cover"
                        />
                      ) : (
                        <div className="space-y-2">
                          <Upload className="h-10 w-10 mx-auto text-primary/80" aria-hidden="true" />
                          <p className="text-sm font-medium text-foreground">
                            Click to upload an image of the issue
                          </p>
                          <p className="text-xs text-muted-foreground">
                            JPEG, PNG, or WEBP up to 5 MB
                          </p>
                        </div>
                      )}
                    </label>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <Label>Location Selection</Label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={getCurrentLocation}
                      className="self-start sm:self-auto"
                    >
                      <MapPin className="h-4 w-4 mr-2 text-accent" />
                      Use Current GPS Location
                    </Button>
                  </div>

                  <LocationPickerMap
                    latitude={latitude}
                    longitude={longitude}
                    onSelectLocation={(lat, lng) => {
                      setLatitude(lat.toString());
                      setLongitude(lng.toString());
                    }}
                  />

                  <div className="space-y-2">
                    <Label htmlFor="location-address">Street Address / Ward / Landmark (Optional)</Label>
                    <Input
                      id="location-address"
                      placeholder="e.g., Near Central Bus Stand, Ward 12"
                      value={locationAddress}
                      onChange={(e) => setLocationAddress(e.target.value)}
                      maxLength={250}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="latitude">Latitude</Label>
                      <Input
                        id="latitude"
                        type="number"
                        step="any"
                        min={-90}
                        max={90}
                        placeholder="e.g., 19.0760"
                        value={latitude}
                        onChange={(e) => setLatitude(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="longitude">Longitude</Label>
                      <Input
                        id="longitude"
                        type="number"
                        step="any"
                        min={-180}
                        max={180}
                        placeholder="e.g., 72.8777"
                        value={longitude}
                        onChange={(e) => setLongitude(e.target.value)}
                        required
                      />
                    </div>
                  </div>
                </div>

                {potentialDuplicates.length > 0 && (
                  <div className="rounded-lg border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <h3 className="text-sm font-bold text-amber-950">
                          Possible Duplicate Complaints Found
                        </h3>
                        <p className="text-xs text-amber-900/80">
                          Similar open issues already exist nearby. You can view &amp; upvote an existing report, or continue submitting if this is a genuinely different problem.
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {potentialDuplicates.map((m) => (
                        <div
                          key={m.issue.id}
                          className="rounded-md border bg-card p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-secondary text-secondary-foreground">
                                {m.issue.complaint_code}
                              </span>
                              <span className="text-sm font-semibold text-foreground">
                                {m.issue.title}
                              </span>
                              <StatusBadge status={m.issue.status} />
                            </div>
                            <p className="text-xs text-muted-foreground">
                              Likelihood: <strong className="text-foreground">{m.score}%</strong> ·{" "}
                              {m.reasons.join(" · ")}
                            </p>
                          </div>
                          <Button variant="outline" size="sm" asChild className="shrink-0">
                            <Link to={`/issues/${m.issue.id}`}>View &amp; Upvote</Link>
                          </Button>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setPotentialDuplicates([])}
                      >
                        Edit Report
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={loading}
                        onClick={() => submitComplaintRecord(potentialDuplicates)}
                      >
                        {loading && <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />}
                        This is a Different Issue — Submit Anyway
                      </Button>
                    </div>
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={loading || checkingDuplicates}>
                  {checkingDuplicates ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Checking for Similar Complaints...
                    </>
                  ) : loading ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Submitting Complaint...
                    </>
                  ) : (
                    "Submit Complaint"
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default ReportIssue;
