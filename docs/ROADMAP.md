# Samwise roadmap

Ideas for after the migration ([MIGRATION-PLAN.md](MIGRATION-PLAN.md)). They come from the
old app's roadmap (`../Samwise/docs/ROADMAP.md`) and its original design spec, and none of
them was built in either app. Rough order; nothing here is scheduled. When one is done,
take it off this list and describe it where the code is documented.

Planned next: **cultivars** of a plant, with their own photos and plantings
([CULTIVARS-PLAN.md](CULTIVARS-PLAN.md)).

## Tasks

The original spec says generated tasks are "editable and deletable afterward", and asks
for a calendar view of the agenda. Neither was built: a task can only be marked done or
not done, and the agenda is a list by date (Google Calendar gives the month view).

- **Editing and deleting a task:** move its date, or drop one occurrence. The API has no
  endpoint for either yet. To decide: what the nightly top-up and `syncPlantTasks` do with
  a generated task that was moved or deleted (today they would add it again), and the
  calendar sync (queue the task in the same transaction).
- **A calendar view** of the agenda, if the list stops being enough.

## Care rules

What there is: one-off rules (days after planting), repeating rules (all year, within some
months, or during the plant's flowering or harvest season) and yearly rules (a month, or
its early or late half).

- **"Every N years"** (e.g. divide every 3 years), counted from the planting year.
- **Seasonal rules for the built-in plants** (today they're vegetables and an annual
  flower).
- **Periods other than a calendar month or its half**: "early spring", "after the first
  bloom".
- **A yearly harvest task** from the harvest months of perennials (rhubarb, strawberries).
- **Suggesting care from a plant's type**, e.g. offering seasonal rules for perennials.

## Plant data

What there is: names (Czech, English, Latin), sun, watering, flowering and harvest months,
plant types (life cycle, growth form, uses), notes and a source link. The plant lookup
fills in names, a description and a picture from Wikidata and Wikipedia, and with a
Perenual key also the sun, watering, plant type and seasons.

- **More care data from Perenual**: the lookup fills in sun, watering, plant type and
  seasons (README, "Plant lookup"). Perenual also gives pruning months, which could become
  a suggested care rule. Plants beyond its free plan's species 1-3000 get no care data.
- **More attributes**: height, spacing, soil, hardiness, flower colour, attracts
  pollinators. Decide what the app uses them for (filters, tasks, the garden view) before
  adding columns.
- **Nursery sites** (only with permission): e.g. Loukykvět has rich plant pages, but its
  copyright protects descriptions and photos, and systematically extracting its catalog
  could infringe its database right. Only with their written agreement, only the facts,
  with a link back. Agreed for now: a plant just stores a link to such a page
  (`source_url`) for the user to read; Samwise doesn't read the page.

## Photos

- **A photo per planting** (how it's doing this year), not just per plant.
