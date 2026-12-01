import type { ReactNode } from "react";
import { useLocation } from "wouter";
import { useFeatureFlags } from "@/features/customer-journey/hooks/use-feature-flags";
import "./QiroxRouteTransition.css";

export default function QiroxRouteTransition({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  const { isLoginNavV1 } = useFeatureFlags();

  if (!isLoginNavV1) return <>{children}</>;

  return (
    <div key={location} className="qirox-route-enter">
      {children}
    </div>
  );
}
