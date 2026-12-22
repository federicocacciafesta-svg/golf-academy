# Shaft lab 0.8

Open [preview08.html](../preview08.html) over HTTPS. This preview adds files beside the existing lab. It reuses the 0.7.2 detector and session adapter and the 0.6 pose and phase utilities. No models or recordings are bundled.

## Review a clip

1. Load a short upright AVC (H.264) MP4 or MOV of a single player and club, with no speed edits. The lab accepts one video track, up to 12 seconds, 100 MiB and 720 source frames. Some camera recordings require an upright H.264 export first. Keep the original for future checks.
2. Select the benchmarked private `club_416.onnx`, choose **Entire clip** and press **Track shaft**. This path needs no SwingNet weights. WebCodecs and MP4Box must supply a verified sequence. The CPU provider is the default. WebGPU is opt-in. The browser loads runtime dependencies from the network and processes the files locally.
3. For optional phase estimates, run SwingNet first or use **Combined analysis**. Weak timing evidence suppresses the markers. In **Phase windows** mode the lab inspects the eight estimates and nearby samples at top, estimated impact and follow-through. A fallback to nominal seeks disables temporal linking. Only full source-frame results are comparable across whole clips.
4. Review the overlay with and without the line. The timeline is scrubbable and the preview shows the same image used by the detector, compressed for display. Export the JSON locally. It includes clip name, timestamps, detections and diagnostics, and may include pose and phase data. Treat it as private.

## What counts as an observation

The primary result is `club.rows[i].observation`. Null means no supported line. The raw per-frame decision and rejection reason are in `shaft`. The old `geometry` box-centre diagnostic is excluded from all shaft measurements. Never substitute it for a missing observation.

- The detector proposes a region. A source-resolution ridge search uses the grip, then the clubhead if the grip is absent. A strong narrow region with no anchor requires stricter pixel evidence.
- Angles are counterclockwise from the image horizontal, modulo 180 degrees. The grid step is 1 degree. Endpoints bound an image fit within the detection region. Physical endpoints, 3D plane and clubface orientation are unknown.
- For a temporal recovery the middle frame must independently contain a strong pixel ridge. Direct fits are required on both adjacent frames. Their prediction is used only to reject incompatible proposals. The recorded angle comes from the middle image. Recovery does not propagate.
- A segment contains at least three consecutive source frames compatible in time, orientation, location and apparent length. Adjacent times must differ by at most 50 ms. The motion limits are provisional. A fast swing can break a segment even when the shaft is visible.
- `linked`, `isolated` and `missing` partition the samples. Recoveries are a subset of observations. A segment can follow a stationary club. Count the moving portion separately. A gap does not prove invisibility.
- Times start at the first displayed sample. Compare `windows[].atPhase` and `nearby` separately. A nearby observation never replaces the phase sample. Phase estimates come from a nominal 30 Hz grid. The timing of physical contact is unknown.
- The frozen region-span test can exclude near-horizontal and near-vertical orientations, especially for thick or loose boxes. Short shafts, motion blur, competing edges, changes in scale and strong foreshortening need targeted testing. No shallowing or coaching diagnosis is derived from these traces.

## Reproduce the checks

Use Node.js 22.12+ from the repository root. Media checks also need FFmpeg and ffprobe. Keep private data and exports outside the repository.

```sh
node --test lab/tests08/shaft.test.mjs
node lab/tests08/replay.mjs /private/audits /private/clips
node lab/tests08/refit.mjs /private/clips/E01_30fps.mp4 /private/E01.json > /private/rechecked.json
node lab/tests08/reference.mjs /private/labels.json /private/full-analyses/*.json > /private/score.json
```

- The unit suite includes simulated decoder outputs. It does not exercise a hardware decoder.
- `replay.mjs` requires the original 512 × 910 clips and the two archived `results.json` files in `shaft_visibility_audit` and `shaft_temporal_audit`. It checks decisions and angles on the archived boxes for 72 key images and 64 neighbours, with both full and cropped pixel reads.
- `refit.mjs` takes the original upright clip plus one full JSON export, from the app or the private viewer. Verify the file identity independently. The script checks IDs, size, number of frames and presentation times, decodes RGB24 and recomputes all pixel fits and associations using the saved boxes. It lists frames differing in angle, method, state or segment. Color conversion can vary by decoder. Re-run the app to test a change to the detector.
- `reference.mjs` is restricted to the original 30 fps reference protocol. It accepts a `shaft-reference-EF-01` object or a comparison export containing `references`. Provide one full analysis per labelled clip. Names are matched after removing the extension and optional `_30fps` suffix. Each label has `clip`, zero-based `frame`, `visibility` and `points` in original image pixels. A `long_visible` label needs two points separated by at least 40 px. Use `short_or_uncertain` or `not_resolvable` for the other strata. The latter must have no points.
- Compare coverage by visibility, isolated fits, gaps and perpendicular line offsets alongside angular differences. Mean angular difference uses matched long references only. Repeated frames of one player are correlated. Validate on new clips with independent references before treating differences as an accuracy estimate.

For a new device, check the same original clip twice on each provider. Compare presentation timestamps, retained-session flags, observations, rejected frames, visibility events and elapsed time. Inspect the source images at disagreements and verify cancellation and subsequent replay. Report timings separately for full tracking and phase windows.
