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

  const explanations = {
    partial_day: 'Today is still in progress. Pick two completed days or two future dates for a recommendation.',
    mixed_dates: 'One date has recorded waits and the other uses estimates. Try two past or two future dates.',
    history_unavailable: 'Part of the archive is unavailable. Try comparing again later.',
    park_coverage: 'There are too few recorded park waits to recommend a day.',
    ride_coverage: 'At least one priority ride lacks enough history for both options. Remove that ride to compare the others.',
  };

  // Generate the same factual boundaries in the browser and at the edge.
  function insightFacts(evidence, parks, rides) {
    const decision = recommend(evidence, parks, rides);
    const { reason, winner, difference } = decision;
    if (reason) {
      const different = rides.length && evidence[0].park !== evidence[1].park;
      const summary = reason === 'ride_coverage' && different
        ? 'A priority ride belongs to just one park. Remove the ride selections for a park-wide comparison.'
        : explanations[reason];
      return { decision, summary, details: [] };
    }

    const future = evidence[0].future;
    const letters = ['A', 'B'];
    const labels = evidence.map(({ park, day }, index) => {
      const date = dateAtNoon(day).toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
      });
      return 'Option ' + letters[index] + ' (' + parkNames[park] + ' on ' + date + ')';
    });
    const basis = rides.length ? 'for your priority rides' : 'across the park';
    const gap = Number(difference.toFixed(1));
    const preferred = winner === 'A' ? 0 : 1;
    const summary = winner
      ? (future ? 'Typical waits' : 'Recorded waits') + ' ' + basis + ' were about ' + gap +
        ' minutes shorter on average for ' + labels[preferred] + '.'
      : 'The average waits ' + basis + ' are less than three minutes apart.';
    const details = [];
    let savings = '';
    if (rides.length) {
      const overall = recommend(evidence, parks, []);
      if (overall.winner && winner && overall.winner !== winner) {
        details.push('The park average favors Option ' + overall.winner + ', but your selected rides favor Option ' + winner + '.');
      }
      const differences = rides.map(({ id, stats }) => ({
        id, delta: stats[0].median - stats[1].median,
      })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
      const largest = differences[0];
      if (rides.length > 1 && Math.abs(largest.delta) >= 1) {
        const ride = evidence.flatMap(item => item.days.map(day => monthFor(item, day)?.rides[largest.id]))
          .find(entry => entry?.name);
        if (ride) details.push(ride.name + ' has the largest gap, about ' +
          Number(Math.abs(largest.delta).toFixed(1)) + ' minutes in favor of Option ' + (largest.delta > 0 ? 'B' : 'A') + '.');
      }
      if (winner) {
        const total = Math.round(difference * rides.length);
        savings = 'About ' + total + ' fewer minutes in posted waits for Option ' + winner +
          ', assuming one visit to ' + (rides.length === 1 ? 'your selected ride.' : 'each selected ride.');
      }
    }
    if (future) {
      if (evidence[0].park === evidence[1].park && evidence[0].days[0] === evidence[1].days[0]) {
        details.push('Both dates use the same weekday history. This estimate cannot distinguish between those weeks.');
      }
      const coverage = parks[0].count === parks[1].count
        ? 'Both park estimates use ' + parks[0].count + ' recent matching weekdays each.'
        : 'The park estimates use ' + parks[0].count + ' matching weekdays for A and ' + parks[1].count + ' for B.';
      details.push(coverage + ' Actual waits may vary.');
      details.push('These estimates reflect recent weekday patterns. Special events and seasonal changes may affect your visit.');
    } else {
      details.push('Daily averages can hide differences between morning and evening waits.');
      details.push('The comparison uses posted waits from the two dates you picked.');
    }
    return { decision, summary, savings, details };
  }

  globalThis.PulseAnalytics = Object.freeze({
    parkNames, MAX_RIDES, validRideId, validOptions, monthFor, loadEvidence,
    rideWaitStats, parkWaitStats, recommend, insightFacts,
  });
})();
