import { lazy, Suspense } from "react";
import { AppUpdateBanner } from "./components/feedback/AppUpdateToast";
import { LandingPage } from "./pages/LandingPage";

const DashboardRoute = lazy(() =>
	import("./hooks/DashboardRoute").then((module) => ({ default: module.DashboardRoute })),
);

function DashboardFallback() {
	return (
		<main className="shell react-shell">
			<section className="panel product-panel react-message" aria-live="polite">
				<h1>Cargando</h1>
				<p className="subtitle">Preparando tu resumen…</p>
			</section>
		</main>
	);
}

export default function App() {
	return (
		<>
			{window.location.pathname === "/" ? (
				<LandingPage />
			) : (
				<Suspense fallback={<DashboardFallback />}>
					<DashboardRoute />
				</Suspense>
			)}
			<AppUpdateBanner />
		</>
	);
}
