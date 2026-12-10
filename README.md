# CivicTrack — Public Issue Reporting and Resolution Platform

CivicTrack is a web platform that empowers citizens to report, upvote, and track public civic issues in their community.

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Lucide Icons
- **Routing & State:** React Router DOM, TanStack React Query
- **Maps:** Mapbox GL JS
- **Backend & Auth:** Supabase (PostgreSQL, Row Level Security, Auth, Storage)

## Local Development

1. **Install dependencies:**
   ```sh
   npm install
   ```

2. **Configure environment variables:**
   Ensure `.env` contains your Supabase project credentials:
   ```env
   VITE_SUPABASE_URL=your_supabase_url
   VITE_SUPABASE_PUBLISHABLE_KEY=your_supabase_anon_key
   ```

3. **Start the development server:**
   ```sh
   npm run dev
   ```

4. **Build for production:**
   ```sh
   npm run build
   ```

## Existing Routes

- `/` — Home page with platform overview and top upvoted issues
- `/auth` — User sign-in and registration
- `/report` — Authenticated civic issue reporting form with photo upload and coordinates
- `/map` — Interactive map view of reported issues
- `/leaderboard` — Community-ranked list of reported issues by upvotes
- `/my-reports` — Authenticated user's submitted reports with delete management
