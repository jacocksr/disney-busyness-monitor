// Shared by the dashboard's classic scripts and the Workers module. No DOM or network dependencies.
(() => {
  'use strict';

  const parkNames = {
    magic_kingdom: 'Magic Kingdom',
    epcot: 'EPCOT',
    hollywood_studios: 'Hollywood Studios',
    animal_kingdom: 'Animal Kingdom',
  };
  const MAX_RIDES = 5;
  const REFERENCE_WEEKS = 8;
  const MIN_REFERENCE_DAYS = 4;
  const MIN_WAIT_DIFFERENCE = 3;
  const dateAtNoon = (day) => new Date(day + 'T12:00:00Z');
  const validPark = (park) => Object.hasOwn(parkNames, park);
  const validRideId = (ride) => /^\d{1,12}$/.test(ride);
  function validDate(day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
    const date = dateAtNoon(day);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
  }

  function shiftEasternDay(day, offset) {
    return new Date(dateAtNoon(day).getTime() + offset * 86400000).toISOString().slice(0, 10);
  }

  function validOptions(options) {
    return Array.isArray(options) && options.length === 2 &&
      options.every((option) => typeof option?.park === 'string' && validPark(option.park) &&
        typeof option.day === 'string' && validDate(option.day)) &&
      (options[0].park !== options[1].park || options[0].day !== options[1].day);
  }

  function daysFor(option, today) {
    if (option.day <= today) return [option.day];
    const weekday = dateAtNoon(option.day).getUTCDay();
    const yesterday = shiftEasternDay(today, -1);
    const daysBack = (dateAtNoon(yesterday).getUTCDay() - weekday + 7) % 7;
    return Array.from({ length: REFERENCE_WEEKS }, (_, index) =>
      shiftEasternDay(yesterday, -(daysBack + index * 7))
    ).reverse();
  }

  const monthOf = (day) => day.slice(0, 7);
  function monthFor(evidence, day) {
    return evidence.months.get(monthOf(day))?.value;
  }

  function waitStats(evidence, daysForRide) {
    const waits = [];
    for (const day of evidence.days) {
      const payload = monthFor(evidence, day);
      const wait = payload && daysForRide(payload)?.[day]?.avg_wait;
      if (Number.isFinite(wait) && wait > 0) waits.push(wait);
    }
    waits.sort((a, b) => a - b);
    const middle = Math.floor(waits.length / 2);
    if (!waits.length) return { count: 0, median: null };
    const median = waits.length % 2 ? waits[middle] : (waits[middle - 1] + waits[middle]) / 2;
    return { count: waits.length, median };
  }

  function rideWaitStats(evidence, id) {
    return waitStats(evidence, (payload) => {
      const entry = payload.rides[id];
      return entry?.park === evidence.park ? entry.days : null;
    });
  }

  const parkWaitStats = (evidenceList) => evidenceList.map((evidence) =>
    waitStats(evidence, (payload) => payload.parks[evidence.park]?.days));

  async function loadEvidence(options, today, getMonth) {
    const dateSets = options.map((option) => daysFor(option, today));
    // A future event may already be present in a loaded month. Request no future history.
    const months = [...new Set(dateSets.flat().map(monthOf))];
    const settlements = await Promise.allSettled(months.map((month) => getMonth(month)));
    const byMonth = new Map(months.map((month, index) => [month, settlements[index]]));
    return options.map((option, index) => {
      const days = dateSets[index];
      const sources = [...new Set(days.map(monthOf))];
      return {
        ...option, days, months: byMonth, future: option.day > today, partial: option.day === today,
        incomplete: sources.some((month) => {
          const response = byMonth.get(month);
          return response.status === 'rejected' && response.reason?.code !== 'month_outside_supported_history';
        }),
      };
    });
  }

  function recommend(evidenceList, parkStats, rideStats) {
    const [a, b] = evidenceList;
    if (evidenceList.some((item) => item.partial)) return { reason: 'partial_day' };
    if (a.future !== b.future) return { reason: 'mixed_dates' };
    if (evidenceList.some((item) => item.incomplete)) return { reason: 'history_unavailable' };
    const minimum = a.future ? MIN_REFERENCE_DAYS : 1;
    if (parkStats.some((item) => item.count < minimum)) return { reason: 'park_coverage' };
    if (rideStats.some((ride) => ride.stats.some((item) => item.count < minimum))) {
      return { reason: 'ride_coverage' };
    }

    const averages = rideStats.length
      ? evidenceList.map((_, index) =>
        rideStats.reduce((sum, ride) => sum + ride.stats[index].median, 0) / rideStats.length)
      : parkStats.map((stats) => stats.median);
    const difference = averages[0] - averages[1];
    const winner = Math.abs(difference) < MIN_WAIT_DIFFERENCE ? null : difference > 0 ? 'B' : 'A';
    return { winner, averages, difference: Math.abs(difference) };
  }

  globalThis.PulseAnalytics = Object.freeze({
    parkNames, MAX_RIDES, validRideId, validOptions, monthFor, loadEvidence,
    rideWaitStats, parkWaitStats, recommend,
  });
})();
