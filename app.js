// =============================================================================
// The Heartbreak Index — app.js
//
// How this file is organized:
//   1. Settings and helpers (team names, logos, number formatting)
//   2. Load the data, then set up the page
//   3. Filters (the dropdowns and checkbox)
//   4. render(): redraws everything whenever something changes
//   5. Chart 1: the Heartbreak map (every loss as a dot)
//   6. Chart 2: game spotlight (one game's full win-probability chart)
//   7. Chart 3: the curse quadrant (big leads blown vs. big comebacks, by team)
//   8. Chart 4: curse heat map (every team, every season)
//   9. The list of games, each with a small win-probability line
//  10. Tooltip helpers
// =============================================================================


// ---------- 1. Settings and helpers ----------

const DATA_FILE = "heartbreak.json";
const BIG_LEAD = 0.90;     // "heartbreak" threshold for the team chart and the map's corner
const LIST_LENGTH = 10;    // how many games to show in the list
const ACCENT = "#b3261e";

// Backup names, in case a team is missing from the data file's team list
const TEAM_NAMES = {
  ARI: "Cardinals", ATL: "Falcons", BAL: "Ravens", BUF: "Bills", CAR: "Panthers",
  CHI: "Bears", CIN: "Bengals", CLE: "Browns", DAL: "Cowboys", DEN: "Broncos",
  DET: "Lions", GB: "Packers", HOU: "Texans", IND: "Colts", JAX: "Jaguars",
  KC: "Chiefs", LA: "Rams", LAC: "Chargers", LV: "Raiders", MIA: "Dolphins",
  MIN: "Vikings", NE: "Patriots", NO: "Saints", NYG: "Giants", NYJ: "Jets",
  PHI: "Eagles", PIT: "Steelers", SEA: "Seahawks", SF: "49ers", TB: "Buccaneers",
  TEN: "Titans", WAS: "Commanders"
};
const teamInfo = abbr => (DATA && DATA.teams && DATA.teams[abbr]) || {};
const teamName = abbr => teamInfo(abbr).name || TEAM_NAMES[abbr] || abbr;
const teamColor = abbr => teamInfo(abbr).color || ACCENT;

// A logo <img>. If the image can't load, it just hides itself.
function logoImg(abbr, cls = "logo") {
  const url = teamInfo(abbr).logo;
  if (!url) return "";
  return `<img class="${cls}" src="${url}" alt="" onerror="this.style.display='none'">`;
}

// Win probability as a percent. Very high values would round up to "100.0%",
// which isn't true (they lost!), so cap the display at ">99.9%".
const pct = p => (p > 0.999 ? ">99.9%" : d3.format(".1%")(p));

// Week label. nflverse numbers playoff rounds as extra weeks after the
// regular season, and the regular season got one week longer in 2021.
function weekLabel(g) {
  if (g.season_type !== "POST") return `Week ${g.week}`;
  const lastRegWeek = g.season >= 2021 ? 18 : 17;
  const round = g.week - lastRegWeek;
  return ["Wild Card", "Divisional round", "Conference championship", "Super Bowl"][round - 1] || "Playoffs";
}

// Same idea in the present tense, for the hover tooltip: "lead 28–3"
function scoreNow(mine, theirs) {
  if (mine > theirs) return `lead ${mine}–${theirs}`;
  if (mine < theirs) return `trail ${mine}–${theirs}`;
  return `tied ${mine}–${theirs}`;
}

// The R script cuts play descriptions at 220 characters. If one was cut,
// trim back to the last full word and add "…" instead of ending mid-word.
function playText(desc) {
  if (!desc || desc.length < 219) return desc || "";
  return desc.slice(0, desc.lastIndexOf(" ")).replace(/[.,;:]+$/, "") + "…";
}

const quarterLabel = q => (q >= 5 ? "OT" : `Q${q}`);

// "led 28–3", "trailed 14–17", or "tied 7–7"
function scoreText(mine, theirs) {
  if (mine > theirs) return `led ${mine}–${theirs}`;
  if (mine < theirs) return `trailed ${mine}–${theirs}`;
  return `tied ${mine}–${theirs}`;
}


// ---------- 2. Load the data, then set up the page ----------

let DATA;                       // filled in once the file loads
const state = {                 // what the reader has chosen
  team: "ALL",
  season: "ALL",
  playoffsOnly: false,
  gameId: null                  // game in the spotlight (null = top game for the filters)
};

d3.json(DATA_FILE)
  .then(data => {
    DATA = data;
    d3.select("#data-note").text(
      `Data: nflverse, via the nflreadr R package. ` +
      `Seasons ${data.meta.seasons[0]}–${data.meta.seasons[1]}. Updated ${data.meta.generated}.`
    );
    setUpFilters();
    render();
  })
  .catch(err => {
    console.error(err);
    d3.select("#map").html(
      `<p class="empty">Couldn't load ${DATA_FILE}. If you opened this file directly,
       run a local server instead (see the README).</p>`
    );
  });


// ---------- 3. Filters ----------

function setUpFilters() {
  const games = DATA.games;

  // Team dropdown: every team that has lost a game, sorted by name
  const teams = Array.from(new Set(games.map(g => g.loser)))
    .sort((a, b) => d3.ascending(teamName(a), teamName(b)));
  const teamSelect = d3.select("#team-select");
  teamSelect.append("option").attr("value", "ALL").text("All teams");
  teams.forEach(t => teamSelect.append("option").attr("value", t).text(teamName(t)));

  // Season dropdown: newest first
  const seasons = Array.from(new Set(games.map(g => g.season))).sort(d3.descending);
  const seasonSelect = d3.select("#season-select");
  seasonSelect.append("option").attr("value", "ALL").text("All seasons");
  seasons.forEach(s => seasonSelect.append("option").attr("value", s).text(`${s} season`));

  // When a filter changes: save it, clear the spotlight choice, redraw
  teamSelect.on("change", function () { state.team = this.value; state.gameId = null; render(); });
  seasonSelect.on("change", function () { state.season = this.value; state.gameId = null; render(); });
  d3.select("#playoffs-only").on("change", function () {
    state.playoffsOnly = this.checked; state.gameId = null; render();
  });
}

function setTeam(team) {
  state.team = team;
  state.gameId = null;
  d3.select("#team-select").property("value", team);
  render();
}

// Put a game in the spotlight and scroll to it
function openGame(gameId) {
  state.gameId = gameId;
  render();
  document.getElementById("spotlight-section").scrollIntoView({ behavior: "smooth", block: "start" });
}

// Redraw when the window is resized (waits until resizing stops)
let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (DATA) render(); }, 200);
});


// ---------- 4. Redraw everything ----------

function render() {
  hideTooltip();
  // Games that pass the season and playoff filters. The team filter is applied
  // separately, because the map and team chart still show every team.
  const byTime = DATA.games.filter(g =>
    (state.season === "ALL" || g.season === +state.season) &&
    (!state.playoffsOnly || g.season_type === "POST")
  );
  const byTeam = byTime
    .filter(g => state.team === "ALL" || g.loser === state.team)
    .sort((a, b) => d3.descending(a.peak_wp, b.peak_wp));

  const spotlightGame =
    DATA.games.find(g => g.game_id === state.gameId) || byTeam[0];

  drawMap(byTime, spotlightGame);
  drawSpotlight(spotlightGame);
  drawTeamChart(byTime);
  // The heat map shows every season, so it only uses the playoffs filter
  drawHeatmap(DATA.games.filter(g => !state.playoffsOnly || g.season_type === "POST"));
  drawGameList(byTeam);
}


// ---------- 5. Chart 1: the Heartbreak map ----------

// Win chances near 100% are where all the interesting games are, so the
// horizontal axis is stretched there: 90% -> 99% -> 99.9% are evenly spaced.
const MAX_P = 0.9995;
const stretch = p => -Math.log10(1 - Math.min(p, MAX_P));

function drawMap(games, selected) {
  const box = d3.select("#map");
  box.selectAll("*").remove();
  if (games.length === 0) {
    box.append("p").attr("class", "empty").text("No games match these filters.");
    return;
  }

  const width = box.node().clientWidth || 720;
  const height = width < 520 ? 360 : 440;
  const m = { top: 16, right: 16, bottom: 46, left: 62 };

  const maxMinute = Math.max(60, d3.max(games, g => g.peak_minute) || 60);
  const x = d3.scaleLinear().domain([0, stretch(MAX_P)]).range([m.left, width - m.right]);
  const y = d3.scaleLinear().domain([0, maxMinute]).range([height - m.bottom, m.top]);

  const svg = box.append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Scatter plot of every loss: losing team's peak chance to win against when in the game it came");

  // Shaded "heartbreak corner": 90%+ in the fourth quarter or later
  svg.append("rect").attr("class", "corner")
    .attr("x", x(stretch(BIG_LEAD))).attr("y", m.top)
    .attr("width", x.range()[1] - x(stretch(BIG_LEAD)))
    .attr("height", y(45) - m.top);
  svg.append("text").attr("class", "corner-label")
    .attr("x", x.range()[1] - 6).attr("y", m.top + 14).attr("text-anchor", "end")
    .text("Heartbreak corner");

  // Axes
  const xTicks = width < 520 ? [0, 0.5, 0.9, 0.99, 0.999] : [0, 0.5, 0.75, 0.9, 0.99, 0.999];
  svg.append("g").attr("class", "axis")
    .attr("transform", `translate(0, ${height - m.bottom})`)
    .call(d3.axisBottom(x).tickValues(xTicks.map(stretch))
      .tickFormat((d, i) => d3.format(xTicks[i] >= 0.99 ? ".1%" : ".0%")(xTicks[i])).tickSize(0).tickPadding(8));
  svg.append("g").attr("class", "grid")
    .selectAll("line").data(xTicks.slice(1)).join("line")
    .attr("x1", d => x(stretch(d))).attr("x2", d => x(stretch(d)))
    .attr("y1", m.top).attr("y2", height - m.bottom);

  const yTicks = [[0, "Kickoff"], [15, "Q2"], [30, "Half"], [45, "Q4"], [60, "OT"]];
  svg.append("g").attr("class", "axis")
    .attr("transform", `translate(${m.left}, 0)`)
    .call(d3.axisLeft(y).tickValues(yTicks.map(d => d[0]))
      .tickFormat((d, i) => yTicks[i][1]).tickSize(0).tickPadding(8));
  svg.append("g").attr("class", "grid")
    .selectAll("line").data(yTicks.slice(1)).join("line")
    .attr("x1", m.left).attr("x2", width - m.right)
    .attr("y1", d => y(d[0])).attr("y2", d => y(d[0]));

  svg.append("text").attr("class", "axis-title")
    .attr("x", (m.left + width - m.right) / 2).attr("y", height - 8).attr("text-anchor", "middle")
    .text("Losing team's best chance to win →");
  svg.append("text").attr("class", "axis-title")
    .attr("transform", `translate(14, ${(m.top + height - m.bottom) / 2}) rotate(-90)`)
    .attr("text-anchor", "middle")
    .text("When it came →");

  // Dots. If a team is picked, its losses are drawn last (on top) in team colors.
  const picked = state.team !== "ALL";
  const ordered = picked
    ? games.filter(g => g.loser !== state.team).concat(games.filter(g => g.loser === state.team))
    : games;

  svg.append("g").selectAll("circle").data(ordered).join("circle")
    .attr("class", g => picked
      ? (g.loser === state.team ? "dot mine" : "dot faded")
      : (g.peak_wp >= BIG_LEAD && g.peak_minute >= 45 ? "dot hot" : "dot"))
    .attr("cx", g => x(stretch(g.peak_wp)))
    .attr("cy", g => y(g.peak_minute))
    .attr("r", g => (picked && g.loser === state.team ? 5 : 2.6))
    .style("fill", g => (picked && g.loser === state.team ? teamColor(g.loser) : null))
    .style("fill-opacity", g => (picked && g.loser === state.team ? 0.9 : null))
    .attr("stroke", g => (picked && g.loser === state.team ? "#fff" : null))
    .attr("stroke-width", 1);

  // Ring around the game that's in the spotlight
  const ring = svg.append("circle").attr("class", "ring").attr("r", 8);
  const placeRing = g => ring
    .attr("cx", x(stretch(g.peak_wp))).attr("cy", y(g.peak_minute))
    .style("display", g ? null : "none");
  if (selected && games.includes(selected)) placeRing(selected); else ring.style("display", "none");

  // Hover/click: find the nearest dot to the mouse (d3.Delaunay does this fast,
  // even with thousands of dots), so readers don't have to hit tiny circles exactly.
  const points = ordered.map(g => [x(stretch(g.peak_wp)), y(g.peak_minute)]);
  const finder = d3.Delaunay.from(points);
  const nearest = event => {
    const [mx, my] = d3.pointer(event, svg.node());
    const i = finder.find(mx, my);
    const [px, py] = points[i];
    return Math.hypot(px - mx, py - my) < 24 ? ordered[i] : null;
  };

  svg.append("rect").attr("class", "hit")
    .attr("x", m.left).attr("y", m.top)
    .attr("width", width - m.left - m.right).attr("height", height - m.top - m.bottom)
    .style("cursor", "pointer")
    .on("mousemove", event => {
      const g = nearest(event);
      if (!g) { hideTooltip(); if (selected && games.includes(selected)) placeRing(selected); else ring.style("display", "none"); return; }
      placeRing(g);
      showTooltip(event,
        `<b>${teamName(g.loser)} lost to the ${teamName(g.winner)}, ${g.loser_final}–${g.winner_final}</b><br>` +
        `${g.season} · ${weekLabel(g)}<br>` +
        `Peaked at ${pct(g.peak_wp)} (${quarterLabel(g.peak_qtr)} ${g.peak_clock})<br><i>Click to open</i>`);
    })
    .on("mouseleave", () => {
      hideTooltip();
      if (selected && games.includes(selected)) placeRing(selected); else ring.style("display", "none");
    })
    .on("click", event => { const g = nearest(event); if (g) { hideTooltip(); openGame(g.game_id); } });
}


// ---------- 6. Chart 2: game spotlight ----------

function drawSpotlight(g) {
  const box = d3.select("#spotlight");
  box.selectAll("*").remove();
  if (!g) {
    box.append("p").attr("class", "empty").text("No games match these filters.");
    return;
  }

  // Header: logos, matchup, date, peak
  box.append("div").attr("class", "spot-head")
    .html(`${logoImg(g.loser, "logo-lg")}<span class="vs">lost to</span>${logoImg(g.winner, "logo-lg")}`);
  box.append("div").attr("class", "spot-title")
    .text(`${teamName(g.loser)} lost to the ${teamName(g.winner)}, ${g.loser_final}–${g.winner_final}`);
  box.append("div").attr("class", "meta")
    .text(`${g.season} season · ${weekLabel(g)} · ${g.game_date}`);
  box.append("div").attr("class", "peak")
    .html(`Peaked at <strong>${pct(g.peak_wp)}</strong> to win: ` +
          `${scoreText(g.peak_loser_pts, g.peak_winner_pts)}, ${quarterLabel(g.peak_qtr)} ${g.peak_clock}`);

  const d = DATA.detail[g.game_id];
  if (!d) {
    box.append("p").attr("class", "note")
      .text("Full game charts are only saved for games where the losing team peaked at 80% or higher.");
    return;
  }

  // ----- the chart -----
  const values = d.wp.concat([0]);            // ends at 0% because they lost
  const width = (box.node().clientWidth || 712) - 32;
  const height = width < 520 ? 240 : 300;
  const m = { top: 28, right: 12, bottom: 30, left: 40 };

  const x = d3.scaleLinear().domain([0, values.length - 1]).range([m.left, width - m.right]);
  const y = d3.scaleLinear().domain([0, 1]).range([height - m.bottom, m.top]);

  const svg = box.append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", `${teamName(g.loser)} chance to win, play by play`);

  // Horizontal gridlines with % labels
  [0, 0.25, 0.5, 0.75, 1].forEach(v => {
    svg.append("line").attr("class", "q-line")
      .attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(v)).attr("y2", y(v))
      .attr("stroke-dasharray", v === 0.5 ? "4 3" : null);
    svg.append("text").attr("class", "q-label")
      .attr("x", m.left - 6).attr("y", y(v)).attr("dy", "0.35em").attr("text-anchor", "end")
      .text(`${v * 100}%`);
  });

  // Quarter dividers along the bottom
  d.quarters.forEach((start, k) => {
    if (k > 0) {
      svg.append("line").attr("class", "q-line")
        .attr("x1", x(start)).attr("x2", x(start)).attr("y1", m.top).attr("y2", height - m.bottom);
    }
    const end = d.quarters[k + 1] ?? values.length - 1;
    svg.append("text").attr("class", "q-label")
      .attr("x", x((start + end) / 2)).attr("y", height - m.bottom + 18).attr("text-anchor", "middle")
      .text(k < 4 ? `Q${k + 1}` : "OT");
  });

  // Shaded area and line
  svg.append("path").attr("class", "spot-area")
    .attr("d", d3.area().x((v, i) => x(i)).y0(y(0)).y1(v => y(v))(values));
  svg.append("path").attr("class", "spot-line")
    .attr("d", d3.line().x((v, i) => x(i)).y(v => y(v))(values));

  // Scoring plays: filled = losing team scored, hollow = winning team scored.
  // A score happens during play i, so we mark the point right after it (i + 1).
  const loserColor = teamColor(g.loser), winnerColor = teamColor(g.winner);
  svg.append("g").selectAll("circle").data(d.scores).join("circle")
    .attr("cx", s => x(s[0] + 1)).attr("cy", s => y(values[s[0] + 1]))
    .attr("r", 4.5)
    .attr("fill", s => (s[1] === 1 ? loserColor : "#fff"))
    .attr("stroke", s => (s[1] === 1 ? "#fff" : winnerColor))
    .attr("stroke-width", 2);

  // Peak and turning point, labeled directly
  const pi = g.peak_play_n - 1, ti = g.turn_play_n - 1;
  svg.append("circle").attr("cx", x(pi)).attr("cy", y(values[pi])).attr("r", 6)
    .attr("fill", ACCENT).attr("stroke", "#fff").attr("stroke-width", 2);
  // Place a label near a point; near the edges, line it up from the side instead of centering
  const label = (px, py, text) => {
    const anchor = px < width * 0.25 ? "start" : px > width * 0.75 ? "end" : "middle";
    const lx = anchor === "start" ? Math.max(m.left, px - 8) : anchor === "end" ? Math.min(width - m.right, px + 8) : px;
    svg.append("text").attr("class", "anno").attr("x", lx).attr("y", py).attr("text-anchor", anchor).text(text);
  };
  const tx = x(ti), ty = y(values[ti]), s = 6;
  svg.append("path")
    .attr("d", `M${tx - s},${ty - s}L${tx + s},${ty + s}M${tx - s},${ty + s}L${tx + s},${ty - s}`)
    .attr("stroke", "var(--text)").attr("stroke-width", 2.5);

  // If the peak and the turning point are close together (often back-to-back
  // plays), use one label so the two don't overlap.
  if (Math.abs(tx - x(pi)) < 90) {
    label(x(pi), y(values[pi]) - 12, `Peak (${pct(g.peak_wp)}), then the turning point`);
  } else {
    label(x(pi), y(values[pi]) - 12, `Peak: ${pct(g.peak_wp)}`);
    label(tx, Math.min(height - m.bottom - 6, ty + 22), "Turning point");
  }

  // Hover: vertical line + quarter, score and win chance at that moment
  const cross = svg.append("line").attr("class", "spark-cross")
    .attr("y1", m.top).attr("y2", height - m.bottom).style("display", "none");
  svg.append("rect").attr("class", "hit")
    .attr("x", m.left).attr("y", m.top)
    .attr("width", width - m.left - m.right).attr("height", height - m.top - m.bottom)
    .on("mousemove", function (event) {
      const [mx] = d3.pointer(event, this);
      const i = Math.max(0, Math.min(values.length - 1, Math.round(x.invert(mx))));
      cross.attr("x1", x(i)).attr("x2", x(i)).style("display", null);
      // score before play i = the last scoring play that happened before it
      const last = d.scores.filter(sc => sc[0] < i).pop();
      const [ls, ws] = last ? [last[2], last[3]] : [0, 0];
      const q = d.quarters.filter(start => start <= i).length;
      const when = i === values.length - 1 ? "Final" : quarterLabel(q);
      showTooltip(event,
        `${when} · ${teamName(g.loser)} ${scoreNow(ls, ws)}` +
        `<br><b>${pct(values[i])}</b> to win`);
    })
    .on("mouseleave", () => { cross.style("display", "none"); hideTooltip(); });

  // Legend + turning point text
  box.append("div").attr("class", "legend").html(
    `<span><i class="swatch" style="background:${loserColor}"></i>${teamName(g.loser)} scored</span>` +
    `<span><i class="swatch" style="background:#fff;border:2px solid ${winnerColor};width:8px;height:8px"></i>${teamName(g.winner)} scored</span>`);
  box.append("div").attr("class", "turn")
    .html(`<b>Turning point</b> (${quarterLabel(g.turn_qtr)} ${g.turn_clock}, ` +
          `${Math.round(-g.turn_swing * 100)} pts of win chance lost): `)
    .append("span").text(playText(g.turn_desc));   // .text() so play descriptions are never treated as HTML
}


// ---------- 7. Chart 3: the curse quadrant ----------
// Each team's logo is placed by two counts (with the current season/playoff filters):
//   across: big leads BLOWN  = losses after reaching a 90%+ chance to win
//   up:     big COMEBACKS    = wins after their chance fell to 10% or less
// These are the same games seen from both sides: when one team blows a 90% lead,
// the other team came back from 10% or less.

function drawTeamChart(games) {
  const box = d3.select("#team-chart");
  box.selectAll("*").remove();

  const big = games.filter(g => g.peak_wp >= BIG_LEAD);
  const blownBy = d3.rollup(big, v => v.length, g => g.loser);
  const comebacksBy = d3.rollup(big, v => v.length, g => g.winner);
  const allTeams = Array.from(new Set(DATA.games.map(g => g.loser)));
  const rows = allTeams.map(team => ({
    team,
    blown: blownBy.get(team) || 0,
    comebacks: comebacksBy.get(team) || 0
  }));

  // Layout
  const width = box.node().clientWidth || 720;
  const narrow = width < 520;
  const height = Math.min(560, Math.round(width * (narrow ? 0.95 : 0.72)));
  const m = { top: 12, right: 12, bottom: 46, left: 52 };
  const size = narrow ? 20 : 30;          // logo size in pixels

  // Same range on both axes, so "more blown" and "more comebacks" are directly comparable
  const lo = Math.max(0, d3.min(rows, d => Math.min(d.blown, d.comebacks)) - 1);
  const hi = d3.max(rows, d => Math.max(d.blown, d.comebacks)) + 1;
  const x = d3.scaleLinear().domain([lo, hi]).range([m.left + size / 2, width - m.right - size / 2]);
  const y = d3.scaleLinear().domain([lo, hi]).range([height - m.bottom - size / 2, m.top + size / 2]);

  // League average splits the chart into four quadrants
  const avg = d3.mean(rows, d => d.blown);   // equals the average of comebacks, since each game has one of each

  const svg = box.append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Team logos placed by big leads blown and big comebacks, split into four quadrants");

  // Shade the "Cursed" quadrant (more blown than average, fewer comebacks than average)
  svg.append("rect").attr("class", "corner")
    .attr("x", x(avg)).attr("y", y(avg))
    .attr("width", x.range()[1] + size / 2 - x(avg))
    .attr("height", y.range()[0] + size / 2 - y(avg));

  // Axes
  const nTicks = narrow ? 5 : 8;
  svg.append("g").attr("class", "axis")
    .attr("transform", `translate(0, ${height - m.bottom + 4})`)
    .call(d3.axisBottom(x).ticks(nTicks).tickFormat(d3.format("d")).tickSize(0).tickPadding(6));
  svg.append("g").attr("class", "axis")
    .attr("transform", `translate(${m.left - 4}, 0)`)
    .call(d3.axisLeft(y).ticks(nTicks).tickFormat(d3.format("d")).tickSize(0).tickPadding(6));
  svg.append("text").attr("class", "axis-title")
    .attr("x", (m.left + width - m.right) / 2).attr("y", height - 8).attr("text-anchor", "middle")
    .text("Big leads blown →");
  svg.append("text").attr("class", "axis-title")
    .attr("transform", `translate(14, ${(m.top + height - m.bottom) / 2}) rotate(-90)`)
    .attr("text-anchor", "middle")
    .text("Big comebacks →");

  // League-average lines
  svg.append("line").attr("class", "spark-mid")
    .attr("x1", x(avg)).attr("x2", x(avg)).attr("y1", m.top).attr("y2", height - m.bottom);
  svg.append("line").attr("class", "spark-mid")
    .attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(avg)).attr("y2", y(avg));

  // Quadrant names in the four corners
  const qx0 = m.left + 4, qx1 = width - m.right - 4, qy0 = m.top + 12, qy1 = height - m.bottom - 6;
  [
    [qx0, qy0, "start", "Charmed", false],
    [qx1, qy0, "end", "Living on the edge", false],
    [qx0, qy1, "start", "Drama-free", false],
    [qx1, qy1, "end", "Cursed", true]
  ].forEach(([qx, qy, anchor, text, hot]) => {
    svg.append("text").attr("class", hot ? "corner-label" : "axis-title")
      .attr("x", qx).attr("y", qy).attr("text-anchor", anchor)
      .style("font-size", "12px").style("fill-opacity", hot ? 1 : 0.55)
      .text(text);
  });

  // Many teams share the same counts, so logos would land on top of each other.
  // A small physics simulation nudges them apart while keeping each one as close
  // as possible to its true spot.
  rows.forEach(d => { d.tx = x(d.blown); d.ty = y(d.comebacks); d.x = d.tx; d.y = d.ty; });
  const sim = d3.forceSimulation(rows)
    .force("x", d3.forceX(d => d.tx).strength(0.6))
    .force("y", d3.forceY(d => d.ty).strength(0.6))
    .force("collide", d3.forceCollide(size / 2 + 1))
    .stop();
  for (let i = 0; i < 200; i++) sim.tick();

  // A thin line from a nudged logo back to its true spot
  svg.append("g").selectAll("line").data(rows.filter(d => Math.hypot(d.x - d.tx, d.y - d.ty) > size * 0.6))
    .join("line").attr("stroke", "var(--muted)").attr("stroke-width", 1).attr("stroke-opacity", 0.5)
    .attr("x1", d => d.tx).attr("y1", d => d.ty).attr("x2", d => d.x).attr("y2", d => d.y);
  svg.append("g").selectAll("circle").data(rows.filter(d => Math.hypot(d.x - d.tx, d.y - d.ty) > size * 0.6))
    .join("circle").attr("r", 2).attr("fill", "var(--muted)")
    .attr("cx", d => d.tx).attr("cy", d => d.ty);

  // One group per team
  const mark = svg.append("g").selectAll("g.team").data(rows).join("g")
    .attr("class", "team")
    .attr("transform", d => `translate(${d.x}, ${d.y})`)
    .style("opacity", d => (state.team === "ALL" || state.team === d.team ? 1 : 0.2))
    .style("cursor", "pointer");

  // Backup badge (team color + abbreviation), shown only if the logo can't load
  mark.append("circle").attr("r", size / 2).attr("fill", d => teamColor(d.team)).style("display", "none");
  mark.append("text")
    .attr("text-anchor", "middle").attr("dy", "0.35em")
    .style("font-size", `${Math.max(7, size / 3.2)}px`).style("fill", "#fff").style("font-weight", 700)
    .style("display", "none").text(d => d.team);

  mark.append("image")
    .attr("href", d => teamInfo(d.team).logo || "")
    .attr("x", -size / 2).attr("y", -size / 2).attr("width", size).attr("height", size)
    .each(function (d) { if (!teamInfo(d.team).logo) showBadge(this); })
    .on("error", function () { showBadge(this); });

  function showBadge(img) {
    const g = d3.select(img.parentNode);
    d3.select(img).remove();
    g.select("circle").style("display", null);
    g.select("text").style("display", null);
  }

  mark.append("rect").attr("class", "hit")
    .attr("x", -size / 2).attr("y", -size / 2).attr("width", size).attr("height", size)
    .on("mousemove", (event, d) => showTooltip(event,
      `<b>${teamName(d.team)}</b><br>` +
      `Blew ${d.blown} big lead${d.blown === 1 ? "" : "s"} (lost after a 90%+ chance)<br>` +
      `Made ${d.comebacks} big comeback${d.comebacks === 1 ? "" : "s"} (won after a 10%-or-less chance)` +
      `<br><i>${state.team === d.team ? "Click to show all teams" : "Click to see their heartbreaks"}</i>`))
    .on("mouseleave", hideTooltip)
    .on("click", (event, d) => setTeam(state.team === d.team ? "ALL" : d.team));

  // One-line summary, readable without hovering (and on phones)
  const cursed = rows
    .map(d => ({ ...d, net: d.blown - d.comebacks }))
    .filter(d => d.net > 0)
    .sort((a, b) => d3.descending(a.net, b.net) || d3.descending(a.blown, b.blown))
    .slice(0, 3);
  box.append("p").attr("class", "note").style("margin-top", "8px")
    .text(cursed.length
      ? "Most cursed (most blown leads minus comebacks): " +
        cursed.map(d => `${teamName(d.team)} (blew ${d.blown}, came back ${d.comebacks})`).join("; ")
      : "No team has blown more big leads than it has come back from, with these filters.");
}


// ---------- 8. Chart 4: curse heat map ----------
// Rows = teams (most cursed overall at the top), columns = seasons.
// Each square = big leads blown minus big comebacks that season.
// Red = more blown leads, blue = more comebacks, gray = even.

const HEAT_COLORS = {
  "-3": "#2e5fa3", "-2": "#7ba3d4", "-1": "#c7d9ee",
  "0": "#efefef",
  "1": "#f4c7c3", "2": "#e57f76", "3": "#b3261e"
};
const heatColor = net => HEAT_COLORS[String(Math.max(-3, Math.min(3, net)))];
const signed = n => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

function drawHeatmap(games) {
  const box = d3.select("#heatmap");
  box.selectAll("*").remove();

  const big = games.filter(g => g.peak_wp >= BIG_LEAD);
  const seasons = Array.from(new Set(DATA.games.map(g => g.season))).sort(d3.ascending);
  const teams = Array.from(new Set(DATA.games.map(g => g.loser)));

  // Count blown leads and comebacks for every team-season
  const cell = new Map();                     // key "TEAM|SEASON" -> {blown, comebacks}
  const get = (t, s) => {
    const k = `${t}|${s}`;
    if (!cell.has(k)) cell.set(k, { team: t, season: s, blown: 0, comebacks: 0 });
    return cell.get(k);
  };
  big.forEach(g => { get(g.loser, g.season).blown++; get(g.winner, g.season).comebacks++; });

  // Overall totals, used to sort the rows
  const rows = teams.map(t => {
    const cells = seasons.map(s => get(t, s));
    const blown = d3.sum(cells, c => c.blown), comebacks = d3.sum(cells, c => c.comebacks);
    return { team: t, cells, blown, comebacks, net: blown - comebacks };
  }).sort((a, b) => d3.descending(a.net, b.net) || d3.descending(a.blown, b.blown));

  // Layout: fixed cell size; on narrow screens the chart scrolls sideways
  const labelW = 122, totalW = 48, cellW = 32, cellH = 20, gap = 2, top = 24;
  const width = labelW + seasons.length * cellW + totalW;
  const height = top + rows.length * cellH + 4;

  const svg = box.append("svg")
    .attr("width", width).attr("height", height)
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label", "Heat map of big leads blown minus big comebacks, by team and season");

  // Column headers: seasons as 'YY, current one highlighted if a season is picked
  svg.selectAll("text.season").data(seasons).join("text")
    .attr("class", "q-label")
    .attr("x", (s, i) => labelW + i * cellW + cellW / 2).attr("y", 14).attr("text-anchor", "middle")
    .style("font-weight", s => (String(s) === state.season ? 700 : null))
    .style("fill", s => (String(s) === state.season ? "var(--text)" : null))
    .text(s => `'${String(s).slice(2)}`);
  svg.append("text").attr("class", "q-label")
    .attr("x", labelW + seasons.length * cellW + totalW / 2).attr("y", 14).attr("text-anchor", "middle")
    .style("font-weight", 700).text("Total");

  const row = svg.selectAll("g.row").data(rows).join("g")
    .attr("class", "row")
    .attr("transform", (d, i) => `translate(0, ${top + i * cellH})`)
    .style("opacity", d => (state.team === "ALL" || state.team === d.team ? 1 : 0.35));

  // Team label: logo + name (click to filter)
  row.filter(d => teamInfo(d.team).logo).append("image")
    .attr("href", d => teamInfo(d.team).logo)
    .attr("x", 0).attr("y", 2).attr("width", 16).attr("height", 16)
    .on("error", function () { d3.select(this).remove(); });
  row.append("text").attr("class", "bar-label")
    .attr("x", 22).attr("y", cellH / 2).attr("dy", "0.35em")
    .style("cursor", "pointer")
    .text(d => teamName(d.team))
    .on("click", (event, d) => setTeam(state.team === d.team ? "ALL" : d.team));

  // Squares, each showing its number so color isn't the only way to read it
  const sq = row.selectAll("g.sq").data(d => d.cells).join("g")
    .attr("class", "sq")
    .attr("transform", (c, i) => `translate(${labelW + i * cellW}, 0)`)
    .style("cursor", "pointer");
  sq.append("rect")
    .attr("x", gap / 2).attr("y", gap / 2)
    .attr("width", cellW - gap).attr("height", cellH - gap).attr("rx", 3)
    .attr("fill", c => heatColor(c.blown - c.comebacks))
    .attr("stroke", c => (String(c.season) === state.season ? "var(--text)" : null))
    .attr("stroke-width", 1.5);
  sq.append("text")
    .attr("x", cellW / 2).attr("y", cellH / 2).attr("dy", "0.35em").attr("text-anchor", "middle")
    .style("font-size", "10px")
    .style("fill", c => (Math.abs(c.blown - c.comebacks) >= 2 ? "#fff" : "var(--text)"))
    .text(c => (c.blown - c.comebacks === 0 ? "" : signed(c.blown - c.comebacks)));
  sq.on("mousemove", (event, c) => showTooltip(event,
      `<b>${teamName(c.team)}, ${c.season}</b><br>` +
      `Blew ${c.blown} big lead${c.blown === 1 ? "" : "s"}, made ${c.comebacks} big comeback${c.comebacks === 1 ? "" : "s"}` +
      `<br><i>Click to see this team's ${c.season} season</i>`))
    .on("mouseleave", hideTooltip)
    .on("click", (event, c) => {
      state.team = c.team; state.season = String(c.season); state.gameId = null;
      d3.select("#team-select").property("value", c.team);
      d3.select("#season-select").property("value", String(c.season));
      render();
    });

  // Overall total
  row.append("text").attr("class", "bar-label")
    .attr("x", labelW + seasons.length * cellW + totalW / 2).attr("y", cellH / 2).attr("dy", "0.35em")
    .attr("text-anchor", "middle").style("font-weight", 700)
    .style("fill", d => (d.net > 0 ? "var(--accent)" : d.net < 0 ? "#2e5fa3" : "var(--muted)"))
    .text(d => signed(d.net));

  // Legend
  const legend = box.append("div").attr("class", "legend");
  [[3, "+3 or more (more blown leads)"], [1, "+1"], [0, "even"], [-1, "−1"], [-3, "−3 or more (more comebacks)"]].forEach(([v, t]) => {
    legend.append("span").html(`<i class="swatch" style="border-radius:2px;background:${heatColor(v)}"></i>${t}`);
  });
}


// ---------- 9. The list of games ----------

function drawGameList(games) {
  // Title reflects the filters
  const who = state.team === "ALL" ? "" : `${teamName(state.team)}: `;
  const kind = state.playoffsOnly ? "playoff losses" : "losses";
  const when = state.season === "ALL" ? "" : ` (${state.season} season)`;
  d3.select("#list-title").text(`${who}Most heartbreaking ${kind}${when}`);

  const top = games.slice(0, LIST_LENGTH);   // already sorted in render()

  const list = d3.select("#game-list");
  list.selectAll("*").remove();

  if (top.length === 0) {
    list.append("li").attr("class", "empty").text("No games match these filters.");
    return;
  }

  top.forEach((g, i) => {
    const card = list.append("li").attr("class", "game");

    card.append("div").attr("class", "rank").text(i + 1);

    const body = card.append("div");
    body.append("div").attr("class", "matchup")
      .html(logoImg(g.loser))
      .append("span")
      .text(`${teamName(g.loser)} lost to the ${teamName(g.winner)}, ${g.loser_final}–${g.winner_final}`);
    body.append("div").attr("class", "meta")
      .text(`${g.season} season · ${weekLabel(g)} · ${g.game_date}`);
    body.append("div").attr("class", "peak")
      .html(`Peaked at <strong>${pct(g.peak_wp)}</strong> to win: ` +
            `${scoreText(g.peak_loser_pts, g.peak_winner_pts)}, ${quarterLabel(g.peak_qtr)} ${g.peak_clock}`);
    body.append("div").attr("class", "turn")
      .html(`<b>Turning point</b> (${quarterLabel(g.turn_qtr)} ${g.turn_clock}, ` +
            `${Math.round(-g.turn_swing * 100)} pts of win chance lost): `)
      .append("span").text(playText(g.turn_desc));

    const d = DATA.detail[g.game_id];
    if (d) {
      drawSparkline(card.append("div").attr("class", "spark"), d.wp, g);
      card.append("div").attr("class", "spark")
        .append("button").attr("class", "open-game")
        .text("Open full game chart ↑")
        .on("click", () => openGame(g.game_id));
    }
  });
}

// A small line chart of the loser's chance to win, play by play
function drawSparkline(container, series, g) {
  const width = container.node().clientWidth || 640, height = 90;
  const m = { top: 8, right: 8, bottom: 8, left: 34 };

  // The line ends at 0% after the final play, because they lost
  const values = series.concat([0]);

  const x = d3.scaleLinear().domain([0, values.length - 1]).range([m.left, width - m.right]);
  const y = d3.scaleLinear().domain([0, 1]).range([height - m.bottom, m.top]);

  const svg = container.append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("role", "img")
    .attr("aria-label",
      `${teamName(g.loser)} win chance over the game, peaking at ${pct(g.peak_wp)} before falling to zero`);

  // Light axis labels at 0%, 50%, 100%, with a dashed line at 50%
  [0, 0.5, 1].forEach(v => {
    svg.append("text").attr("class", "spark-axis")
      .attr("x", m.left - 6).attr("y", y(v)).attr("dy", "0.35em").attr("text-anchor", "end")
      .text(`${v * 100}%`);
  });
  svg.append("line").attr("class", "spark-mid")
    .attr("x1", m.left).attr("x2", width - m.right).attr("y1", y(0.5)).attr("y2", y(0.5));

  // The line itself
  const line = d3.line().x((d, i) => x(i)).y(d => y(d));
  svg.append("path").attr("class", "spark-line").attr("d", line(values));

  // Peak (dot) and turning point (X). play_n counts from 1; our array counts from 0.
  const pi = g.peak_play_n - 1;
  svg.append("circle")
    .attr("cx", x(pi)).attr("cy", y(values[pi])).attr("r", 5)
    .attr("fill", ACCENT).attr("stroke", "#fff").attr("stroke-width", 2);

  const ti = g.turn_play_n - 1;
  const tx = x(ti), ty = y(values[ti]), s = 5;
  svg.append("path")
    .attr("d", `M${tx - s},${ty - s}L${tx + s},${ty + s}M${tx - s},${ty + s}L${tx + s},${ty - s}`)
    .attr("stroke", "var(--text)").attr("stroke-width", 2);
}


// ---------- 10. Tooltip helpers ----------

const tooltip = d3.select("#tooltip");

function showTooltip(event, html) {
  tooltip.html(html).attr("hidden", null);
  const pad = 12;
  const { width, height } = tooltip.node().getBoundingClientRect();
  let left = event.clientX + pad;
  let top = event.clientY + pad;
  if (left + width > window.innerWidth) left = event.clientX - width - pad;   // keep it on screen
  if (top + height > window.innerHeight) top = event.clientY - height - pad;
  tooltip.style("left", `${left}px`).style("top", `${top}px`);
}

function hideTooltip() {
  tooltip.attr("hidden", true);
}
