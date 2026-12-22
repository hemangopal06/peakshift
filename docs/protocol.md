# Evaluation plan

Written before fitting. Freeze 2022–23 for learning, 2024 for probability calibration and calendar 2025 for evaluation. Drop incomplete region-days. Fit one pooled histogram gradient boosting classifier with fixed parameters. Predict membership in the four highest actual demand hours per UTC day (ties go to earlier hours). Inputs are calendar, balancing authority and the full day's archived operator forecast. This assumes those forecasts are available together before scheduling. Historical revisions and publication latency prevent a point-in-time guarantee.

Primary forecast metric is hourly Brier score. Compare with constant prevalence, empirical training probability by forecast rank, and the raw classifier. Report calibration by probability band, by region and by month. Flag groups with rising error, without assuming a cause.

Primary decision benchmark is a 16-hour job anywhere in the day with at most two blocks. Also evaluate a continuous 8-hour job within 00–12, and 5 hours within 16–24 in at most two blocks. Measure actual top-four collisions per region-day against immediate start, exact minimum forecast MW sum and a hindsight lower bound. Report paired uncertainty for the comparison to minimum forecast sum by resampling seven-day blocks with all regions together. Retain unfavorable results.

Acceptance criteria include deterministic feasible schedules, agreement with exhaustive search on small cases, identical browser and offline risk scores to one part per million, full coverage of eligible holdout days, browser interaction and documented reproduction. A negative finding on predictive or decision value must remain visible. No claim about prices, carbon, reliability or deployed workload savings.
