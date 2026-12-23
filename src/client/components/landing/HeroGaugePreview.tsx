import { useId, useRef, type KeyboardEvent } from "react";
import {
	DEFAULT_HERO_GAUGE_SCENARIO,
	HERO_GAUGE_SCENARIOS,
	formatHeroClp,
	type HeroGaugeScenarioId,
} from "./heroGaugeScenarios";
import "./hero-gauge-preview.css";

const RING_RADIUS = 54;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export interface HeroGaugePreviewProps {
	scenario: HeroGaugeScenarioId;
	onScenarioChange: (scenario: HeroGaugeScenarioId) => void;
	compact?: boolean;
}

export function HeroGaugePreview({ scenario, onScenarioChange, compact = false }: HeroGaugePreviewProps) {
	const labelId = useId();
	const tablistId = useId();
	const tabsRef = useRef<Array<HTMLButtonElement | null>>([]);
	const active = HERO_GAUGE_SCENARIOS.find((item) => item.id === scenario) ?? HERO_GAUGE_SCENARIOS[0];
	const spent = Math.min(Math.max(active.spent, 0), 1);
	const dashOffset = RING_CIRCUMFERENCE * (1 - spent);
	const remainingText = formatHeroClp(active.remaining);
	const perDayText = formatHeroClp(active.perDay);

	const move = (delta: number) => {
		const index = HERO_GAUGE_SCENARIOS.findIndex((item) => item.id === active.id);
		const next = HERO_GAUGE_SCENARIOS[(index + delta + HERO_GAUGE_SCENARIOS.length) % HERO_GAUGE_SCENARIOS.length];
		onScenarioChange(next.id);
		const nextIndex = HERO_GAUGE_SCENARIOS.findIndex((item) => item.id === next.id);
		tabsRef.current[nextIndex]?.focus();
	};

	const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "ArrowRight" || event.key === "ArrowDown") {
			event.preventDefault();
			move(1);
		} else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
			event.preventDefault();
			move(-1);
		} else if (event.key === "Home") {
			event.preventDefault();
			onScenarioChange(HERO_GAUGE_SCENARIOS[0].id);
			tabsRef.current[0]?.focus();
		} else if (event.key === "End") {
			event.preventDefault();
			const last = HERO_GAUGE_SCENARIOS.length - 1;
			onScenarioChange(HERO_GAUGE_SCENARIOS[last].id);
			tabsRef.current[last]?.focus();
		}
	};

	return (
		<div
			className={`hero-gauge-preview hero-gauge-preview--${active.id}${compact ? " hero-gauge-preview--compact" : ""}`}
			data-scenario={active.id}
		>
			<div className="hero-gauge-preview-ambient" aria-hidden="true" />
			<div className="hero-gauge-preview-ring">
				<svg viewBox="0 0 140 140" role="img" aria-labelledby={labelId}>
					<circle className="hero-gauge-preview-track" cx="70" cy="70" r={RING_RADIUS} fill="none" />
					<circle
						className="hero-gauge-preview-arc"
						cx="70"
						cy="70"
						r={RING_RADIUS}
						fill="none"
						strokeDasharray={`${RING_CIRCUMFERENCE.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`}
						strokeDashoffset={dashOffset.toFixed(2)}
						transform="rotate(-90 70 70)"
					/>
				</svg>
				<div className="hero-gauge-preview-center">
					<small id={labelId}>Te quedan</small>
					<strong>{remainingText}</strong>
					<em>{perDayText} por día</em>
				</div>
			</div>
			<div className="hero-gauge-preview-copy" aria-live="polite">
				<p className="hero-gauge-preview-status">{active.label}</p>
				<p className="hero-gauge-preview-projection">{active.projection}</p>
			</div>
			<div
				className="hero-gauge-preview-tabs"
				role="tablist"
				aria-label="Escenarios del medidor"
				id={tablistId}
				onKeyDown={onTabKeyDown}
			>
				{HERO_GAUGE_SCENARIOS.map((item, index) => {
					const selected = item.id === active.id;
					return (
						<button
							key={item.id}
							ref={(node) => { tabsRef.current[index] = node; }}
							type="button"
							role="tab"
							id={`${tablistId}-${item.id}`}
							aria-selected={selected}
							tabIndex={selected ? 0 : -1}
							className="hero-gauge-preview-tab"
							onClick={() => onScenarioChange(item.id)}
						>
							{item.label}
						</button>
					);
				})}
			</div>
			<p className="hero-gauge-preview-note">Ejemplo sintético · sin datos reales</p>
		</div>
	);
}

export { DEFAULT_HERO_GAUGE_SCENARIO };
