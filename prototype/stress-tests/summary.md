# Arbio Prototype Stress-Test Summary

- **Generated at**: 2026-11-28T23:19:22.631Z
- **Mode**: `all`
- **Node runtime**: v26.13.1

## Executive Scoreboard

| Suite | Passed | Failed | Notes |
| --- | ---: | ---: | --- |
| 1. Data Layer & 95-Reservation Sweep (`FDData` + `FDStay`) | 748 | 0 | 95 reservations swept across 10 units |
| 2. Original 14 Situations (`situations.json`) | 42 | 0 | 42 turns (32 matched, 10 fallback) |
| 3. 6 Scripted Scenarios + Engine + FDBus/FDLink | 39 | 0 | Full branch replays, photo/freeText, timer cleanup, live sync |
| 4. Generated Stress Situations (Situations / Assertions) | 60/60 sit (181/181 assertions) | 0 sit (0 assertions) | situations-emergencies.json (20), situations-access-stay.json (20), situations-guest-comms.json (20) |
| 5. Sous Copilot + Synthetic Live Bus Stress | 48 | 0 | Shift Board, drafts, checks, call, handover, tour, live XSS |

## Baseline Suites (1, 2, 3, 5): All checks passed

## Stress-Test Results by Category (Suite 4)

| Category | Situations Passed | Assertions Passed |
| --- | ---: | ---: |
| emergencies | 20/20 | 55/55 |
| access_stay | 20/20 | 63/63 |
| guest_comms | 20/20 | 63/63 |

## Failure Clusters by Root-Cause Module (Suite 4)

| Module | Failed Assertions |
| --- | ---: |

## Failing Stress Situations Detail

