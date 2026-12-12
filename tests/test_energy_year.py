"""Replay the same hourly load and tariffs as Maison through Energy backfill."""

import json
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from custom_components.clacamieu.energy.periods import (
    CumulativeSample,
    CumulativeSeries,
    Metric,
    PriceSample,
)

BRUSSELS = ZoneInfo("Europe/Brussels")


def test_energy_year() -> None:
    """Compare closed periods with independent integer Wh and tariff sums."""
    data = json.loads(Path(__file__).with_name("energy-year.json").read_text())
    start = datetime.fromisoformat(data["start"])
    end = datetime.fromisoformat(data["end"])
    samples = [CumulativeSample(start, 0)]
    prices: list[PriceSample] = []
    total_wh = 0
    hours = []
    for index in range(8760):
        at = start + timedelta(hours=index)
        local = at.astimezone(BRUSSELS)
        wh = data["hourlyWh"][index % len(data["hourlyWh"])]
        cents = data["peakCents"] if 7 <= local.hour < 22 else data["offPeakCents"]
        hours.append((local, wh, wh * cents))
        total_wh += wh
        samples.append(CumulativeSample(at + timedelta(hours=1), total_wh / 1000))
        if not prices or prices[-1].price_per_unit != cents / 100:
            prices.append(PriceSample(at, cents / 100))

    energy = CumulativeSeries(samples)
    cost = energy.priced(prices)
    assert cost is not None
    assert energy.last_sample.at == end
    for metric in (Metric.TODAY, Metric.THIS_WEEK, Metric.THIS_MONTH, Metric.THIS_YEAR):
        usage = energy.historical_values(metric, BRUSSELS, end)
        charges = cost.historical_values(metric, BRUSSELS, end)
        # The opening Thursday through Sunday lack a Monday baseline.
        covered = hours[4 * 24 :] if metric is Metric.THIS_WEEK else hours
        wh = charge = 0
        for (local, delta, amount), reading, price in zip(
            covered, usage, charges, strict=True
        ):
            if local.hour == 0 and (
                metric is Metric.TODAY
                or (metric is Metric.THIS_WEEK and local.weekday() == 0)
                or (metric is Metric.THIS_MONTH and local.day == 1)
            ):
                wh = charge = 0
            wh += delta
            charge += amount
            assert reading.start == price.start == local.astimezone(start.tzinfo)
            assert reading.value == wh / 1000, (metric, local)
            assert price.value == charge / 100_000, (metric, local)
