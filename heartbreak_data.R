# heartbreak_data.R
# ---------------------------------------------------------------------------
# Data step for the Heartbreak Index.
#
# The question: for every NFL game that didn't end in a tie, how sure was the
# LOSING team that it was going to win, at its best moment?
#
# "How sure" = nflverse's pre-play win probability that also accounts for the
# pregame point spread (vegas_home_wp). We take the loser's highest value in
# the game ("peak"), then find the single play after that peak that hurt them
# most ("turning point").
#
# Output: heartbreak.json, which the web page reads.
# Run from the project folder:  Rscript heartbreak_data.R
# Packages: install.packages(c("nflreadr", "dplyr", "jsonlite"))
# ---------------------------------------------------------------------------

library(nflreadr)
library(dplyr)
library(jsonlite)

FIRST_SEASON    <- 2010
LAST_SEASON     <- nflreadr::most_recent_season()
SERIES_MIN_PEAK <- 0.80  # keep full play-by-play detail only for games where the loser peaked at 80%+
OUT_FILE        <- "heartbreak.json"

keep_cols <- c(
  "game_id", "season", "week", "season_type", "game_date",
  "home_team", "away_team", "home_score", "away_score", "result",
  "play_id", "qtr", "time", "quarter_seconds_remaining", "desc",
  "play_type", "two_point_attempt", "own_kickoff_recovery",
  "total_home_score", "total_away_score", "vegas_home_wp"
)

# Load one season at a time and keep only the columns we need,
# so we never hold the full ~370-column play-by-play in memory.
load_season <- function(s) {
  message("Loading ", s, " ...")
  load_pbp(s) |>
    select(any_of(keep_cols)) |>
    # drops ties (result == 0), unfinished games (result NA), and plays with no win prob
    filter(!is.na(vegas_home_wp), !is.na(result), result != 0)
}

pbp <- bind_rows(lapply(FIRST_SEASON:LAST_SEASON, load_season))

# Use one abbreviation per franchise, even if it moved (Chargers, Raiders, Rams)
fix_team <- function(x) recode(x, SD = "LAC", OAK = "LV", STL = "LA", LAR = "LA")
pbp <- pbp |> mutate(home_team = fix_team(home_team), away_team = fix_team(away_team))
if (!"own_kickoff_recovery" %in% names(pbp)) pbp$own_kickoff_recovery <- NA

# Fill each missing value with the last known value; any missing at the very
# start get the first known value.
fill_down <- function(x) {
  i <- cummax(ifelse(is.na(x), 0L, seq_along(x)))
  x[replace(i, i == 0L, NA)]
}
fill_both <- function(x) rev(fill_down(rev(fill_down(x))))

# --- Every play, from the losing team's point of view ----------------------
# result = home score - away score, so result > 0 means the home team won.
# NOTE: total_home_score / total_away_score are the score AFTER each play,
# so the score BEFORE a play is the previous row's value (lag).
# WHY "unreliable" rows: the model's numbers only make sense on real plays
# from scrimmage. Example: 2013 Browns at Patriots. Before New England's late
# TD the Browns were at 97.9%; on the extra point right after it, the model
# says 100%. Kickoffs, timeouts and kickoff penalties had the same problem.
# So we trust the model only on scrimmage plays, and on every other row we
# carry over the last trustworthy number.
scrimmage_types <- c("pass", "run", "punt", "field_goal", "qb_kneel", "qb_spike")
plays <- pbp |>
  mutate(
    home_won     = result > 0,
    loser        = if_else(home_won, away_team, home_team),
    winner       = if_else(home_won, home_team, away_team),
    loser_wp_raw = if_else(home_won, 1 - vegas_home_wp, vegas_home_wp),
    loser_after  = if_else(home_won, total_away_score, total_home_score),
    winner_after = if_else(home_won, total_home_score, total_away_score),
    scrimmage    = play_type %in% scrimmage_types |
      # "no_play" covers both penalties that wipe out a real play AND
      # timeouts. Real plays start with the game clock, like "(2:00)";
      # timeouts ("Timeout #3 by ATL at 01:49.") don't.
      (play_type %in% "no_play" &
         grepl("^\\(\\d{0,2}:\\d{2}\\)", desc) &
         !grepl("kicks|extra point|TWO-POINT|Timeout", desc, ignore.case = TRUE)),
    unreliable   = !scrimmage | coalesce(two_point_attempt == 1, FALSE),
    onside_rec   = play_type %in% "kickoff" & coalesce(own_kickoff_recovery == 1, FALSE),
    return_td    = play_type %in% "kickoff" & grepl("TOUCHDOWN", desc)
  ) |>
  arrange(game_id, play_id) |>
  group_by(game_id) |>
  mutate(
    play_n        = row_number(),
    n_plays       = n(),
    loser_wp      = fill_both(if_else(unreliable, NA_real_, loser_wp_raw)),
    loser_before  = lag(loser_after,  default = 0),
    winner_before = lag(winner_after, default = 0),
    # change in the loser's win prob from this play to the next
    # (after the last play, the loser's win prob is 0 because they lost)
    step = lead(loser_wp, default = 0) - loser_wp,
    # a "run" = one trustworthy play plus any unreliable rows right after it
    run  = cumsum(!unreliable),
    # minutes into the game when this play started (overtime counts past 60)
    ot_len = if_else(season >= 2017 & season_type == "REG", 600, 900),
    minute = if_else(
      qtr <= 4,
      ((qtr - 1) * 900 + (900 - quarter_seconds_remaining)) / 60,
      (3600 + (qtr - 5) * 900 + pmax(0, ot_len - quarter_seconds_remaining)) / 60
    )
  ) |>
  # Because unreliable plays carry the old number, a whole run's change shows up
  # at its end. Give that change to the play that most likely caused it:
  # a recovered onside kick, else a kickoff-return TD, else the trustworthy play
  # that started the run (e.g. the touchdown or field goal itself).
  group_by(game_id, run) |>
  mutate(
    credit = if (any(onside_rec)) which(onside_rec)[1]
    else if (any(return_td)) which(return_td)[1]
    else 1L,
    swing  = if_else(row_number() == credit, sum(step), 0)
  ) |>
  ungroup()

# --- One row per game: basic info -------------------------------------------
game_info <- plays |>
  group_by(game_id) |>
  summarise(
    season       = first(season),
    week         = first(week),
    season_type  = first(season_type),
    game_date    = first(game_date),
    loser        = first(loser),
    winner       = first(winner),
    loser_final  = if_else(first(home_won), first(away_score), first(home_score)),
    winner_final = if_else(first(home_won), first(home_score), first(away_score)),
    n_plays      = first(n_plays),
    .groups = "drop"
  )

# --- The loser's best moment ------------------------------------------------
peak <- plays |>
  filter(!unreliable) |>
  group_by(game_id) |>
  slice(which.max(loser_wp)) |>          # first play where the loser hit its max
  ungroup() |>
  transmute(
    game_id,
    peak_wp          = round(loser_wp, 4),
    peak_play_n      = play_n,
    peak_qtr         = qtr,
    peak_clock       = time,
    peak_minute      = round(minute, 2),
    peak_loser_pts   = loser_before,      # score going into that play
    peak_winner_pts  = winner_before
  )

# --- The play after the peak that hurt the loser most -----------------------
turning <- plays |>
  inner_join(select(peak, game_id, peak_play_n), by = "game_id") |>
  filter(play_n >= peak_play_n) |>
  group_by(game_id) |>
  slice(which.min(swing)) |>
  ungroup() |>
  transmute(
    game_id,
    turn_play_n = play_n,
    turn_swing  = round(swing, 4),
    turn_qtr    = qtr,
    turn_clock  = time,
    turn_desc   = substr(desc, 1, 220)
  )

games <- game_info |>
  inner_join(peak, by = "game_id") |>
  inner_join(turning, by = "game_id") |>
  arrange(desc(peak_wp))

# --- Play-by-play detail for the most heartbreaking games -------------------
# For these games the page draws a full win-prob chart, so we also save
# where each quarter starts and every scoring play.
detail_plays <- plays |>
  filter(game_id %in% games$game_id[games$peak_wp >= SERIES_MIN_PEAK]) |>
  arrange(game_id, play_n)

detail <- lapply(split(detail_plays, detail_plays$game_id), function(d) {
  scores <- d |>
    mutate(l_gain = loser_after - loser_before, w_gain = winner_after - winner_before) |>
    filter(l_gain > 0 | w_gain > 0)
  list(
    wp = round(d$loser_wp, 3),
    # index (counting from 0) of the first play of each quarter / OT
    quarters = unname(sapply(split(d$play_n, d$qtr), min)) - 1,
    # each scoring play: [index, who scored (1 = loser, 0 = winner), loser score after, winner score after]
    scores = unname(lapply(seq_len(nrow(scores)), function(k) c(
      scores$play_n[k] - 1,
      as.integer(scores$l_gain[k] > 0),
      scores$loser_after[k],
      scores$winner_after[k]
    )))
  )
})

# --- Team names, colors and logos -------------------------------------------
teams <- load_teams() |>
  transmute(team_abbr, name = team_nick, color = team_color, logo = team_logo_espn)
teams <- setNames(
  lapply(seq_len(nrow(teams)), function(k) as.list(teams[k, c("name", "color", "logo")])),
  teams$team_abbr
)

# --- Write the file ---------------------------------------------------------
out <- list(
  meta = list(
    generated   = format(Sys.time(), "%Y-%m-%d %H:%M %Z"),
    seasons     = c(FIRST_SEASON, LAST_SEASON),
    n_games     = nrow(games),
    wp_source   = "nflverse vegas_home_wp (pre-play win probability, spread-adjusted)",
    detail_min_peak = SERIES_MIN_PEAK
  ),
  teams  = teams,
  games  = games,
  detail = detail
)
write_json(out, OUT_FILE, auto_unbox = TRUE, dataframe = "rows", digits = NA, na = "null")

# --- Sanity check: eyeball these against games you remember ----------------
message("\nWrote ", OUT_FILE, " (", round(file.size(OUT_FILE) / 1e6, 2), " MB), ",
        nrow(games), " games, ", length(detail), " with full detail.\n")
message("Top 15 heartbreaks:")
games |>
  head(15) |>
  transmute(season, week, loser, winner,
            final = paste0(loser_final, "-", winner_final),
            peak = sprintf("%.1f%%", 100 * peak_wp),
            at = paste0("Q", peak_qtr, " ", peak_clock),
            score_before = paste0(peak_loser_pts, "-", peak_winner_pts)) |>
  print(n = 15)