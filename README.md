# The Heartbreak Index

The NFL's most painful losses since 2010: games a team was almost sure to win, and then didn't.

## How it works

1. `heartbreak_data.R` pulls play-by-play data from nflverse (via `nflreadr`). For each game, it finds the losing team's peak win probability and the play after that peak that hurt them most. It writes the results to `heartbreak.json`.
2. `index.html`, `style.css` and `app.js` read that file and draw the charts with D3.

## Update the data

```
Rscript heartbreak_data.R
```

## View it on your computer

Browsers won't load the data file if you just double-click `index.html`, so start a small local server from this folder:

```
python3 -m http.server 8000
```

Then open http://localhost:8000

## Data and method

- Win probability: nflfastR's pre-play model that also accounts for the pregame point spread (`vegas_home_wp`).
- The model's numbers are only used on real plays from scrimmage. On extra points, two-point tries, kickoffs and timeouts they don't make sense (for example, a team's chances going *up* right after the other team scores), so those rows carry over the number from the last real play.
- Turning point: when a touchdown and a recovered onside kick happen back to back, the drop between them can't be split, so it's credited to the onside kick.
- The map's horizontal axis is stretched near 100% (90%, 99% and 99.9% are evenly spaced) so the closest calls don't pile up on top of each other.
- Team logos and colors come from nflverse's `load_teams()`. Logos are NFL trademarks, used here for a personal, non-commercial project.
- Ties and unfinished games are left out.
- Data: [nflverse](https://github.com/nflverse).
