// Shared by the dashboard's classic scripts and the Workers module. No DOM or network dependencies.
(() => {
  'use strict';

  const parkNames = {
    magic_kingdom: 'Magic Kingdom',
    epcot: 'EPCOT',
    hollywood_studios: 'Hollywood Studios',
    animal_kingdom: 'Animal Kingdom',
  };
  const MAX_RIDES = 20;
  const letters = 'ABCD';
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
    return Array.isArray(options) && options.length >= 2 && options.length <= letters.length &&
      options.every((option) => typeof option?.park === 'string' && validPark(option.park) &&
        typeof option.day === 'string' && validDate(option.day)) &&
      new Set(options.map(({ park, day }) => park + day)).size === options.length;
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

  // Give each weekday equal weight even when one date has more samples.
  function waitPeriods(readings, future, easternTime) {
    const periods = [[], [], []];
    for (const { day, points } of readings) {
      const buckets = [[], [], []];
      for (const [seconds, wait] of points) {
        if (!(wait > 0)) continue;
        const local = easternTime(new Date(seconds * 1000));
        if (local.day !== day) continue;
        buckets[local.hour < 11 ? 0 : local.hour < 17 ? 1 : 2].push(wait);
      }
      buckets.forEach((values, i) => {
        if (values.length >= 3) periods[i].push(values.reduce((a, b) => a + b, 0) / values.length);
      });
    }
    return periods.map(values => {
      if (values.length < (future ? MIN_REFERENCE_DAYS : 1)) return null;
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      return (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2;
    });
  }

  // Weight each standard attraction equally within its park. A ride's hourly
  // buckets contribute in proportion to their sample counts within the period.
  function parkPeriods(summary, park, weekday, standard) {
    const periods = [[], [], []];
    const minimum = summary?.min_samples_for_reliable || 15;
    for (const ride of Object.values(summary?.rides || {})) {
      if (ride.park !== park || !standard(ride)) continue;
      const counts = [0, 0, 0], totals = [0, 0, 0];
      for (const [key, bucket] of Object.entries(ride.buckets || {})) {
        if (!key.startsWith(weekday + '_')) continue;
        const hour = Number(key.slice(4));
        if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isFinite(bucket?.samples) ||
            bucket.samples < minimum || !Number.isFinite(bucket.avg_wait) || bucket.avg_wait <= 0) continue;
        const i = hour < 11 ? 0 : hour < 17 ? 1 : 2;
        counts[i] += bucket.samples;
        totals[i] += bucket.samples * bucket.avg_wait;
      }
      counts.forEach((count, i) => {
        if (count) periods[i].push(totals[i] / count);
      });
    }
    return periods.map(values => values.length >= 3
      ? values.reduce((sum, value) => sum + value, 0) / values.length : null);
  }

  // Compare the same favorites once each, including unequal list sizes.
  function hopOrder(groups, finish) {
    if (groups.length !== 2 || ![1, 2].includes(finish) ||
        groups.some(group => !group.length || group.some(values =>
          !Number.isFinite(values[0]) || !Number.isFinite(values[finish])))) return null;
    const totals = groups.map(group => [0, finish].map(period =>
      group.reduce((sum, values) => sum + values[period], 0)));
    const forward = totals[0][0] + totals[1][1];
    const reverse = totals[1][0] + totals[0][1];
    const difference = Math.abs(forward - reverse);
    const first = reverse < forward ? 1 : 0;
    return { first, difference, similar: difference < MIN_WAIT_DIFFERENCE,
      waits: [totals[first][0], totals[1 - first][1]] };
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

  function selectedRideStats(evidence, ids) {
    const months = [...evidence[0].months.values()];
    return ids.map(id => ({
      id,
      ride: months.find(month => month.value?.rides[id])?.value.rides[id],
      stats: evidence.map(item => rideWaitStats(item, id)),
    }));
  }

  function favorites(evidence, rides) {
    return evidence.map(({ park }, index) => {
      const list = rides.filter(item => item.ride?.park === park ||
        (!item.ride && evidence.every(option => option.park === park)));
      const minimum = evidence[index].future ? MIN_REFERENCE_DAYS : 1;
      const complete = list.length && list.every(item => item.stats[index].count >= minimum);
      const average = complete ? list.reduce((sum, item) => sum + item.stats[index].median, 0) / list.length : null;
      return { list, average };
    });
  }

  function recommend(evidenceList, parkStats, rideStats) {
    if (evidenceList.some(item => item.partial)) return { reason: 'partial_day' };
    if (evidenceList.some(item => item.future !== evidenceList[0].future)) return { reason: 'mixed_dates' };
    if (evidenceList.some(item => item.incomplete)) return { reason: 'history_unavailable' };
    const minimum = evidenceList[0].future ? MIN_REFERENCE_DAYS : 1;
    if (parkStats.some(item => item.count < minimum)) return { reason: 'park_coverage' };
    let averages = parkStats.map(stats => stats.median);
    if (rideStats.length) {
      const groups = favorites(evidenceList, rideStats);
      if (rideStats.some(ride => !groups.some(group => group.list.includes(ride)))) return { reason: 'ride_coverage' };
      if (groups.some(group => !group.list.length)) return { reason: 'missing_favorites' };
      if (groups.some(group => group.average === null)) return { reason: 'ride_coverage' };
      averages = groups.map(group => group.average);
    }
    const order = averages.map((_, i) => i).sort((a, b) => averages[a] - averages[b]);
    const difference = averages[order[1]] - averages[order[0]];
    const winner = difference + 1e-9 < MIN_WAIT_DIFFERENCE ? null : letters[order[0]];
    return { winner, averages, difference, order };
  }

  const explanations = {
    partial_day: 'Today is still in progress. Pick completed days or future dates for a recommendation.',
    mixed_dates: 'Recorded waits and estimates use different data. Pick all past or all future dates.',
    history_unavailable: 'Part of the archive is unavailable. Try comparing again later.',
    park_coverage: 'There are too few recorded park waits to recommend a day.',
    missing_favorites: 'Pick at least one favorite at each park, or clear your rides to compare park averages.',
    ride_coverage: 'A selected ride lacks enough history. Remove it to compare the others.',
  };

  function insightFacts(evidence, parks, rides) {
    const decision = recommend(evidence, parks, rides);
    const { reason, winner, difference, order } = decision;
    if (reason) return { decision, summary: explanations[reason], details: [] };
    const future = evidence[0].future;
    const samePark = evidence.every(item => item.park === evidence[0].park);
    const pair = evidence.length === 2;
    const labels = evidence.map(({ park, day }, index) => {
      const date = dateAtNoon(day).toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
      });
      return 'Option ' + letters[index] + ' (' + parkNames[park] + ' on ' + date + ')';
    });
    const basis = rides.length ? 'for your priority rides' : 'across the park';
    const [best, next] = order;
    const round = n => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(n);
    const summary = winner
      ? (future ? 'Typical waits' : 'Recorded waits') + ' ' + basis + ' were about ' + round(difference) +
        ' minutes shorter on average for ' + labels[best] +
        (pair ? '.' : ' than for runner-up ' + labels[next] + '.')
      : 'The two lowest averages ' + basis + ' are less than three minutes apart (Options ' +
        letters[best] + ' and ' + letters[next] + ').';
    const details = [];
    let savings = '';
    if (rides.length) {
      const overall = recommend(evidence, parks, []);
      if (overall.winner && winner && overall.winner !== winner) {
        details.push('The park average favors Option ' + overall.winner + ', but your selected rides favor Option ' + winner + '.');
      }
      if (samePark) {
        const differences = rides.map(({ ride, stats }) => ({
          ride, delta: stats[best].median - stats[next].median,
        })).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
        const largest = differences[0];
        if (rides.length > 1 && largest.ride?.name && Math.abs(largest.delta) >= 1) {
          details.push(largest.ride.name + ' has the largest gap between ' + letters[best] + ' and ' +
            letters[next] + ', about ' + round(Math.abs(largest.delta)) + ' minutes in favor of Option ' +
            letters[largest.delta > 0 ? next : best] + '.');
        }
        if (winner) {
          savings = 'About ' + Math.round(difference * rides.length) + ' fewer minutes in posted waits for Option ' + winner +
            ' compared with Option ' + letters[next] + ', assuming one visit to each selected ride.';
        }
      } else {
        const groups = favorites(evidence, rides);
        if (!winner && overall.winner) {
          const index = overall.order[0];
          const place = pair ? parkNames[evidence[index].park] : labels[index];
          details.push('Want to fit in extra rides? ' + place + ' has the edge. Park-wide waits ' +
            (future ? 'typically average ' : 'averaged ') + round(overall.difference) +
            ' minutes less' + (pair ? ' than at ' + parkNames[evidence[1 - index].park] : ' than the next best option') + '.');
        }
        if (winner && groups[best].list.length !== groups[next].list.length) {
          const more = groups[best].list.length > groups[next].list.length ? best : next;
          const fewer = more === best ? next : best;
          details.push('You picked ' + groups[more].list.length + ' rides for ' + labels[more] + ' and ' +
            groups[fewer].list.length + ' for ' + labels[fewer] + '. Leave more time for the longer list.');
        }
        for (const i of [best, next]) {
          const longest = groups[i].list.reduce((a, b) => a.stats[i].median >= b.stats[i].median ? a : b);
          if (longest.ride?.name && groups[i].list.length > 1) {
            details.push('Check the time windows for ' + longest.ride.name + '. At about ' + round(longest.stats[i].median) +
              ' minutes, it has the longest average wait on your ' + parkNames[evidence[i].park] + ' list.');
          }
        }
      }
    }
    if (!samePark && rides.length && details.length >= 2) {
      return { decision, summary, savings, details };
    }
    if (future) {
      if (samePark && evidence.every(item => item.days[0] === evidence[0].days[0])) {
        details.push('These dates use the same weekday history. This estimate cannot distinguish between those weeks.');
      }
      details.push('Check the park calendar before you commit. A special event can change the usual weekday pattern.');
      details.push('These estimates use up to eight weeks of matching weekdays. Check again closer to your trip.');
    } else {
      if (rides.length) {
        details.push('Tap a ride to see whether going earlier or later made a bigger difference.');
        if (!samePark) details.push('Try Park Hopper to compare both park orders for the same day.');
      } else {
        details.push('Pick a few must-do rides to see if they change the call.');
        details.push('Check the park waits table to see which time of day usually has the shortest lines.');
      }
    }
    return { decision, summary, savings, details };
  }

  globalThis.PulseAnalytics = Object.freeze({
    previewHost: 'pp-update-park-pulse.jacocksr.workers.dev',
    parkNames, MAX_RIDES, MIN_REFERENCE_DAYS, validDate, validRideId, validOptions, monthFor, loadEvidence,
    letters, parkPeriods, hopOrder, waitPeriods, selectedRideStats, favorites, rideWaitStats, parkWaitStats, recommend, insightFacts,
  });
})();
