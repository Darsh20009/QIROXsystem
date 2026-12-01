import { lazy, Suspense } from "react";
import QiroxLoadingScreen from "@/components/QiroxLoadingScreen";
import { useFeatureFlags } from "@/features/customer-journey/hooks/use-feature-flags";

const LoginLegacy = lazy(() => import("./LoginLegacy"));
const LoginWorkspaceV1 = lazy(() => import("./LoginWorkspaceV1"));

export default function Login() {
  const { isLoginNavV1 } = useFeatureFlags();
  const SelectedLogin = isLoginNavV1 ? LoginWorkspaceV1 : LoginLegacy;

  return (
    <Suspense fallback={<QiroxLoadingScreen compact />}>
      <SelectedLogin />
    </Suspense>
  );
}
