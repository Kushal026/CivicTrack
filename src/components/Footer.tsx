import { Link } from "react-router-dom";
import CivicTrackLogo from "./CivicTrackLogo";

const Footer = () => {
  return (
    <footer className="border-t bg-secondary text-secondary-foreground mt-auto">
      <div className="container mx-auto px-4 sm:px-6 py-10">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2.5 bg-white/95 px-3 py-1.5 rounded-lg">
              <CivicTrackLogo size="sm" />
            </div>
            <p className="text-sm text-secondary-foreground/80 max-w-md">
              CivicTrack — Public Issue Reporting and Resolution Platform. Empowering residents and municipalities to build safer, cleaner neighborhoods.
            </p>
          </div>

          <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            <Link to="/report" className="text-secondary-foreground/85 hover:text-white transition-colors">
              Report Issue
            </Link>
            <Link to="/map" className="text-secondary-foreground/85 hover:text-white transition-colors">
              Map View
            </Link>
            <Link to="/leaderboard" className="text-secondary-foreground/85 hover:text-white transition-colors">
              Leaderboard
            </Link>
            <Link to="/my-reports" className="text-secondary-foreground/85 hover:text-white transition-colors">
              My Reports
            </Link>
          </nav>
        </div>

        <div className="mt-8 pt-6 border-t border-white/15 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-secondary-foreground/70">
          <p>© {new Date().getFullYear()} CivicTrack. All rights reserved.</p>
          <p>Public Issue Reporting &amp; Resolution Platform</p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
