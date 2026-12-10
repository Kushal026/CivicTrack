const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateIssueInput(input: {
  title: string;
  description: string;
  latitude: string;
  longitude: string;
}): string | null {
  const title = input.title.trim();
  const description = input.description.trim();
  const lat = Number(input.latitude);
  const lng = Number(input.longitude);

  if (title.length < 3 || title.length > 200) {
    return "Title must be between 3 and 200 characters.";
  }
  if (description.length < 10 || description.length > 4000) {
    return "Description must be between 10 and 4,000 characters.";
  }
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return "Latitude must be a valid number between -90 and 90.";
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    return "Longitude must be a valid number between -180 and 180.";
  }
  return null;
}

export function validateImageFile(file: File): string | null {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
    return "Only JPEG, PNG, and WEBP images are allowed.";
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return "Image size must be 5 MB or less.";
  }
  return null;
}

export function validateProfileInput(input: {
  name: string;
  phone: string;
  address: string;
}): string | null {
  if (input.name.trim().length < 2 || input.name.trim().length > 100) {
    return "Full name must be between 2 and 100 characters.";
  }
  if (input.phone.trim().length > 25) {
    return "Phone number must be 25 characters or fewer.";
  }
  if (input.address.trim().length > 300) {
    return "Address must be 300 characters or fewer.";
  }
  return null;
}

export function validateFeedbackInput(input: {
  rating: number;
  comment: string;
}): string | null {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) {
    return "Please select a rating between 1 and 5 stars.";
  }
  if (input.comment.trim().length > 1000) {
    return "Feedback comment must be 1,000 characters or fewer.";
  }
  return null;
}

export function buildUserStoragePath(userId: string, fileName: string, prefix = "issue"): string {
  const ext = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const uniqueId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${userId}/${prefix}-${uniqueId}.${ext}`;
}
