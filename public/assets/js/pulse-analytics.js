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
  function waitPeriods(readings, future, easternTime, guardEvening = false) {
    const periods = [[], [], []];
    for (const { day, points } of readings) {
      const buckets = [[], [], []];
      const evening = [];
      for (const [seconds, wait] of points) {
        if (!(wait > 0)) continue;
        const local = easternTime(new Date(seconds * 1000));
        if (local.day !== day) continue;
        if (local.hour >= 17) evening.push(seconds);
        buckets[local.hour < 11 ? 0 : local.hour < 17 ? 1 : 2].push(wait);
      }
      buckets.forEach((values, i) => {
        if (guardEvening && i === 2 && Math.max(...evening) - Math.min(...evening) < 3600) return;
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
  function parkPeriods(summary, park, weekday, standard, coverage = {}, closeHour = 24) {
    const periods = [[], [], []];
    const eveningHours = new Map();
    const eveningRides = [];
    const minimum = summary?.min_samples_for_reliable || 15;
    for (const ride of Object.values(summary?.rides || {})) {
      if (ride.park !== park || !standard(ride)) continue;
      const counts = [0, 0, 0], totals = [0, 0, 0];
      const evening = [];
      for (const [key, bucket] of Object.entries(ride.buckets || {})) {
        if (!key.startsWith(weekday + '_')) continue;
        const hour = Number(key.slice(4));
        if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isFinite(bucket?.samples) ||
            bucket.samples < minimum || !Number.isFinite(bucket.avg_wait) || bucket.avg_wait <= 0) continue;
        const i = hour < 11 ? 0 : hour < 17 ? 1 : 2;
        if (i === 2) {
          if (hour < closeHour) {
            evening.push({ hour, bucket });
          }
          continue;
        }
        counts[i] += bucket.samples;
        totals[i] += bucket.samples * bucket.avg_wait;
      }
      // Rare late openings can still clear the feed's absolute threshold.
      // Require at least half this ride's typical midday sampling depth.
      const depth = counts[1] / 6;
      const reliable = evening.filter(({ bucket }) => bucket.samples >= depth / 2);
      for (const { hour } of reliable) eveningHours.set(hour, (eveningHours.get(hour) || 0) + 1);
      eveningRides.push(reliable);
      counts.forEach((count, i) => {
        if (count) periods[i].push(totals[i] / count);
      });
    }
    // A single closing-hour sample is not representative of an evening.
    let until = 17;
    while (eveningHours.get(until) >= 3) until++;
    coverage.hours = until - 17;
    if (coverage.hours >= 2) {
      for (const ride of eveningRides) {
        const hours = ride.filter(entry => entry.hour < until);
        if (hours.length < 2) continue;
        const samples = hours.reduce((sum, { bucket }) => sum + bucket.samples, 0);
        periods[2].push(hours.reduce((sum, { bucket }) => sum + bucket.samples * bucket.avg_wait, 0) / samples);
      }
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

  async function loadEvidence(options, today, getMonth, withReference = false) {
    const dateSets = options.map((option) => daysFor(option, today));
    // A future event may already be present in a loaded month. Request no future history.
    // Freeze a common baseline before the trip. Never use later observations.
    const anchor = options.reduce((day, o) => o.day < day ? o.day : day, today);
    const reference = withReference ? Array.from({ length: 56 }, (_, i) => shiftEasternDay(anchor, -1 - i)) : [];
    const months = [...new Set([...dateSets.flat(), ...reference].map(monthOf))];
    const settlements = await Promise.allSettled(months.map((month) => getMonth(month)));
    const byMonth = new Map(months.map((month, index) => [month, settlements[index]]));
    return options.map((option, index) => {
      const days = dateSets[index];
      const sources = [...new Set(days.map(monthOf))];
      return {
        ...option, days, reference: withReference ? reference : null, months: byMonth, future: option.day > today, partial: option.day === today,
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

  // Compare like with like. Keep minutes separate from the fractional change
  // relative to this park's (or this set of favorites') own recent history.
  function tripScores(evidence, ids) {
    const rides = selectedRideStats(evidence, ids);
    const unknown = rides.some(r => !r.ride || !evidence.some(e => e.park === r.ride.park));
    const baselines = new Map();
    return evidence.map((item, i) => {
      const selected = rides.filter(r => r.ride?.park === item.park);
      const favorites = selected.length;
      const targets = favorites ? selected.map(r => r.stats[i]) : parkWaitStats([item]);
      const min = item.future ? MIN_REFERENCE_DAYS : 1;
      const average = values => values.reduce((sum, n) => sum + n, 0) / values.length;
      const daily = item.days.map(day => monthFor(item, day)?.parks[item.park]?.days[day]);
      const counts = daily.map(d => d?.ride_count).filter(n => Number.isInteger(n) && n > 0);
      const coverage = counts.length ? Math.round(average(counts)) : null;
      const info = { favorites, coverage, score: null };
      if (unknown || item.incomplete || item.partial || !item.reference ||
          item.reference.some(day => {
            const month = item.months.get(monthOf(day));
            return month?.status === 'rejected' && month.reason?.code !== 'month_outside_supported_history';
          }) ||
          (!favorites && coverage !== null && coverage < 3) ||
          targets.some(t => t.count < min)) return info;
      if (!baselines.has(item.park)) {
        const ref = { ...item, days: item.reference };
        const stats = favorites ? selected.map(r => rideWaitStats(ref, r.id)) : parkWaitStats([ref]);
        baselines.set(item.park, stats.every(s => s.count >= 21) ? average(stats.map(s => s.median)) : null);
      }
      const usual = baselines.get(item.park);
      if (!usual) return info;
      const wait = average(targets.map(t => t.median));
      return { ...info, wait, usual, score: wait / usual - 1 };
    });
  }

  // One state per subset of parks. Only the previous day's states can add a
  // stop, so no two stops land on the same date. At most 16 states per day.
  function tripPlan(scores, width) {
    if (!Number.isInteger(width) || width < 1 || width > 4 || scores.length % width ||
        !scores.length || scores.some(s => !Number.isFinite(s.score))) return null;
    const length = Math.min(width, scores.length / width);
    let states = new Map([[0, { cost: 0, stops: [] }]]);
    for (let d = 0; d < scores.length; d += width) {
      const next = new Map(states);
      for (const [mask, path] of states) {
        for (let p = 0; p < width; p++) {
          const bit = 1 << p;
          if (mask & bit) continue;
          const cost = path.cost + scores[d + p].score;
          const prior = next.get(mask | bit);
          if (!prior || cost < prior.cost - 1e-9) {
            next.set(mask | bit, { cost, stops: [...path.stops, d + p], tied: Boolean(path.tied) });
          } else if (Math.abs(cost - prior.cost) < 1e-9) {
            next.set(mask | bit, { ...prior, tied: true });
          }
        }
      }
      states = next;
    }
    const [best, second] = [...states.values()].filter(path => path.stops.length === length)
      .sort((a, b) => a.cost - b.cost);
    return { stops: best.stops, tied: best.tied || Boolean(second && second.cost - best.cost < 1e-9) };
  }

  // Rebuild the same bounded day-major matrix on both sides of the Worker.
  function plannerOptions(parks, days) {
    if (!Array.isArray(parks) || !Array.isArray(days) || !parks.length || parks.length > 4 ||
        !days.length || days.length > 14 || days.length * parks.length < 2 ||
        new Set(parks).size !== parks.length || parks.some(p => typeof p !== 'string' || !validPark(p)) ||
        days.some((d, i) => typeof d !== 'string' || !validDate(d) || (i && d <= days[i - 1])) ||
        Date.parse(days.at(-1)) - Date.parse(days[0]) > 13 * 86400000) return null;
    return days.flatMap(day => parks.map(park => ({ park, day })));
  }

  function relativeLeader(scores) {
    const sorted = scores.map((_, i) => i).sort((a, b) => scores[a].score - scores[b].score);
    const [a, b] = sorted;
    return scores[b].score - scores[a].score < .05 - 1e-9 ? null : a;
  }

  function plannerFacts(evidence, ids, scores = tripScores(evidence, ids)) {
    const width = new Set(evidence.map(e => e.park)).size;
    const single = width === evidence.length;
    const future = evidence[0].future;
    const reason = evidence.some(e => e.partial) ? 'partial_day' :
      evidence.some(e => e.future !== future) ? 'mixed_dates' :
      evidence.some(e => e.incomplete) ? 'history_unavailable' :
      scores.some(s => s.score === null) ? 'baseline' : null;
    if (reason) return { decision: { reason }, details: [], summary: explanations[reason] ||
      'There isn’t enough history to compare these waits with a usual day. Try other dates or fewer favorites.' };

    const park = i => parkNames[evidence[i].park];
    const date = i => dateAtNoon(evidence[i].day).toLocaleDateString('en-US', {
      weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
    });
    const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
    const minutes = n => format.format(n) + ' min';
    const basis = i => scores[i].favorites ? 'per favorite' : 'across the park';
    const estimate = future ? 'estimated' : 'recorded';
    const details = [];
    if (single) {
      const leader = relativeLeader(scores);
      const shortest = scores.reduce((a, s, i) => s.wait < scores[a].wait ? i : a, 0);
      const summary = leader === null ? 'The front-runners are within five percentage points of each other relative to their usual waits.' :
        park(leader) + ' looks best against its own history. The ' + estimate + ' wait is ' +
        minutes(scores[leader].wait) + ' compared with its usual ' + minutes(scores[leader].usual) + '.';
      if (leader !== shortest) {
        details.push('If you’re going by minutes alone, ' + park(shortest) + ' has the lowest average at ' +
          minutes(scores[shortest].wait) + '. The parks have different ride lineups.');
      } else {
        details.push('It also has the lowest average in minutes among your parks.');
      }
      details.push('Compare your must-do rides to see whether the park averages tell the same story for your list.');
      return { decision: { leader }, summary, details };
    }

    const { stops, tied } = tripPlan(scores, width);
    // Compare each assigned stop with the same park on the other included dates.
    const tradeoffs = stops.map(i => {
      const alternatives = scores.map((_, j) => j).filter(j => j !== i && j % width === i % width)
        .sort((a, b) => scores[a].wait - scores[b].wait);
      const other = alternatives[0];
      return { i, other, gain: scores[other].wait - scores[i].wait };
    }).sort((a, b) => b.gain - a.gain);
    const { i, other, gain } = tradeoffs[0];
    const summary = gain >= 1 ?
      'Keep ' + date(i) + ' for ' + park(i) + ' if you can. The ' + estimate + ' wait ' + basis(i) +
        ' is ' + minutes(scores[i].wait) + ', about ' + minutes(gain) + ' lower than the next best date, ' + date(other) + '.' :
      'For ' + park(i) + ' on ' + date(i) + ', the ' + estimate + ' wait is ' + minutes(scores[i].wait) + ' ' + basis(i) + '.';
    const conflict = tradeoffs.find(t => t.gain <= -1);
    if (conflict) {
      const taken = stops.find(j => evidence[j].day === evidence[conflict.other].day);
      if (taken !== undefined) details.push(park(conflict.i) + ' averages ' + minutes(-conflict.gain) +
        ' less ' + basis(conflict.i) + ' on ' + date(taken) + '. The plan reserves that day for ' + park(taken) + '.');
    }
    if (ids.length) {
      const swings = selectedRideStats(evidence, ids).flatMap(({ ride, stats }) => {
        const stop = stops.find(j => evidence[j].park === ride?.park);
        if (stop === undefined || !ride?.name) return [];
        const alt = stats.map((_, j) => j).filter(j => j !== stop && evidence[j].park === ride.park)
          .sort((a, b) => stats[a].median - stats[b].median)[0];
        return [{ name: ride.name, stop, alt, delta: stats[alt].median - stats[stop].median }];
      }).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
      const r = swings[0];
      if (r && Math.abs(r.delta) >= 1) details.push(r.name + ' averages ' + minutes(Math.abs(r.delta)) +
        ' less on ' + date(r.delta > 0 ? r.stop : r.alt) + ' than on ' + date(r.delta > 0 ? r.alt : r.stop) + '.');
    }
    const flexible = evidence.filter((e, j) => j % width === 0 && !stops.some(k => evidence[k].day === e.day));
    if (flexible.length) {
      const j = evidence.indexOf(flexible[0]);
      const backup = stops.map(k => ({ k, cost: scores[j + k % width].wait - scores[k].wait }))
        .sort((a, b) => a.cost - b.cost)[0];
      details.push('If your plans change, moving ' + park(backup.k) + ' to ' + date(j) +
        (Math.abs(backup.cost) < .1 ? ' would leave the average virtually unchanged.' :
          ' would ' + (backup.cost > 0 ? 'add ' : 'save ') + 'about ' + minutes(Math.abs(backup.cost)) + ' ' + basis(backup.k) + '.'));
    }
    const event = stops.find(j => monthFor(evidence[j], evidence[j].day)?.special_events?.[evidence[j].park]?.[evidence[j].day]);
    if (event !== undefined) details.unshift('Check event admission and hours at ' + park(event) + ' on ' + date(event) + ' before committing.');
    if (tied) details.push('Another schedule scored equally well. Use reservations or park hours to break the tie.');
    details.push(future ? 'These estimates use matching weekdays. Special events can change the pattern.' :
      'These are past posted waits. Check hours before using this pattern for another trip.');
    return { decision: { stops, tied }, summary, details };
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

  // These walk-throughs and landmarks are not useful standby recommendations.
  function attractionEligible(ride) {
    if (['355', '13764', '13763', '1188'].includes(String(ride?.id))) return false;
    const name = String(ride?.name || '').toLowerCase().replace(/[^a-z]/g, '');
    return !!name && !/(swissfamilytreehouse|casey(?:s|jr)?splash|cinderellas?castle)/.test(name) &&
      !/^(?:mainstreet(?:usa|vehicles)?|themainstreetusa)$/.test(name);
  }

  // Input is the fresh, open standby list. Keep films searchable and selectable,
  // but do not let a screening displace a ride in an unfiltered recommendation.
  function attractionPlan(rides, selected, typical, filtered = false) {
    const options = rides.filter(r => filtered || selected.has(String(r.id)) ||
      !/\b(?:vacation fun|animated short|short film festival|circle-vision|impressions de france|once upon a studio theater)\b/i.test(r.name))
      .map(ride => {
        const favorite = selected.has(String(ride.id));
        const usual = typical(ride);
        const delta = usual ? usual - ride.wait_time : 0;
        // A meaningful dip can outweigh a slightly shorter line. Cap its influence
        // so even a very unusual wait cannot dominate an otherwise quick option.
        const opportunity = delta >= 10 ? Math.min(12, delta * .4) : 0;
        const score = ride.wait_time - (favorite ? 12 : 0) - opportunity;
        return { ride, favorite, usual, delta, score };
      });
    if (!options.length) return null;
    const shortest = options.reduce((a, b) => b.ride.wait_time < a.ride.wait_time ? b : a);
    options.sort((a, b) => a.score - b.score || Number(b.favorite) - Number(a.favorite) ||
      b.delta - a.delta || a.ride.name.localeCompare(b.ride.name));
    const lead = options[0];
    const quicker = lead.ride.wait_time - shortest.ride.wait_time >= 5;
    const saved = !lead.favorite && options.find(r => r.favorite);
    const dip = options.find(r => r !== lead && r.delta >= 15 && r.ride.wait_time <= lead.ride.wait_time + 15);
    const alternate = saved || (quicker ? shortest : dip);
    const tied = options.some(r => r !== lead && r.ride.wait_time === lead.ride.wait_time);
    return { lead, alternate, shortest, tied, count: options.length };
  }

  // The app owns every ride and number. The model can only write the connective copy.
  function validAttractionCopy(text, hasAlternate, tone) {
    if (typeof text !== 'string' || text.length > 220 || !/[.!?]$/.test(text) ||
        !/^[A-Za-z][A-Za-z .,!?:;'’“”\[\]—-]+$/.test(text)) return false;
    const slots = text.match(/\[\[[A-Z]+\]\]/g) || [];
    if (slots.join('/') !== (hasAlternate ? '[[PICK]]/[[ALT]]' : '[[PICK]]')) return false;
    if (!hasAlternate) {
      // A model may introduce the pick, never complete it with an invented ride description.
      if (!/\s\[\[PICK\]\][.!?]$/.test(text)) return false;
      const lead = text.split('[[PICK]]')[0];
      if (/[.!?]/.test(lead) || text.split(/\s+/).length > (tone === 'brief' ? 8 : 15)) return false;
      if (/\b(?:carousel|coaster|carriage|scenic|queue time|waits?|line is|backup is|itinerary has spoken|as an ai|placeholder|standby|walk.on|nearby|available|hurry|rush|must.do|worth the wait|best ride|your favorite)\b/i.test(text)) return false;
      if (['dry', 'chaos', 'playful'].includes(tone) && /^(?:try|ride|choose|pick|head (?:to|for)|go (?:to|for)|start (?:at|with)|I.d start with) \[\[PICK\]\][.!]$/i.test(text)) return false;
    }
    const words = text.replace(/\[\[(?:PICK|ALT)\]\]/g, ' ');
    if (/[\[\]]/.test(words) || words.split(/\s+/).filter(Boolean).length > 40 ||
        (words.match(/[.!?](?=\s|$)/g) || []).length > 2) return false;
    // Numbers, names, wait assertions and operational claims must not come from the model.
    const prose = words.replace(/(^|[.!?]\s+)([A-Z])/g, (_, lead, first) => lead + first.toLowerCase());
    return !/[A-Z]/.test(prose.replace(/\bI(?=[’'\s]|$)/g, 'i')) &&
      !/\b(?:open|opens|closed?|closing|reopen\w*|operating|running|typical|usual|below|above|shorter|longer|faster|slower|minutes?|hours?|tickets?|admission|free|guarantee\w*|always|never|will|today|tomorrow|one|two|three|four|five|six|seven|eight|nine|ten|hundred|shortest|longest|percent|dollars?|treehouse|casey|cinderella|main street|hell|shit|fuck)\b/i.test(words);
  }

  globalThis.PulseAnalytics = Object.freeze({
    insightWindow: 30 * 60 * 1000, attractionEligible, attractionPlan, validAttractionCopy,
    previewHost: 'pp-update-park-pulse.jacocksr.workers.dev',
    parkNames, MAX_RIDES, MIN_REFERENCE_DAYS, validDate, validRideId, validOptions, monthFor, loadEvidence,
    letters, tripScores, tripPlan, plannerOptions, plannerFacts, relativeLeader, parkPeriods, hopOrder, waitPeriods, selectedRideStats, favorites, rideWaitStats, parkWaitStats, recommend, insightFacts,
  });
})();
