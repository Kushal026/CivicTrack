import { ReactNode } from "react";
import { Navigate, Link } from "react-router-dom";
import { ShieldAlert } from "lucide-react";
import { useAuth, AppRole } from "@/contexts/AuthContext";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { LoadingState } from "@/components/StateFeedback";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface ProtectedRouteProps {
  children: ReactNode;
  allowedRoles?: AppRole[];
}

const ProtectedRoute = ({ children, allowedRoles }: ProtectedRouteProps) => {
  const { user, role, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Navbar user={user} />
        <main className="flex-1 flex items-center justify-center">
          <LoadingState message="Verifying session and permissions..." />
        </main>
        <Footer />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/auth" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(role)) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Navbar user={user} />
        <main className="flex-1 container mx-auto px-4 py-16 flex items-center justify-center">
          <Card className="max-w-md w-full border-destructive/30 shadow-[var(--shadow-card)]">
            <CardContent className="pt-8 pb-6 px-6 text-center space-y-4">
              <div className="mx-auto h-12 w-12 rounded-full bg-destructive/10 text-destructive flex items-center justify-center">
                <ShieldAlert className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="text-xl font-bold text-foreground">Access Restricted</h1>
              <p className="text-sm text-muted-foreground">
                Your current role (<span className="font-semibold">{role.replace("_", " ")}</span>) does not have permission to access this area.
              </p>
              <Button asChild className="w-full">
                <Link to="/">Return to Home</Link>
              </Button>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  return <>{children}</>;
};

export default ProtectedRoute;
