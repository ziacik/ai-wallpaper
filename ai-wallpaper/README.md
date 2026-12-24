# AI Wallpaper CLI

Generate vivid, varied desktop wallpapers with the OpenAI Images API. This is the desktop CLI in the Nx monorepo; the Android application is separate.

## Requirements

- Linux desktop (GNOME for the optional spanning mode)
- Node.js 22+
- OpenAI API key with access to GPT-Image-2.6 and GPT-6 Luna
- A configured desktop wallpaper backend (existing npm wallpaper package)

## Install

From the repository root:

    npm install
    npx nx run ai-wallpaper:build
    npm link --workspace=ai-wallpaper
    export OPENAI_API_KEY='your-key'

Run ai-wallpaper doctor to check local configuration. Keep the API key in your normal shell environment. Image requests incur API charges.

The commands ai-wallpaper and wallpaper are aliases. If the new alias is unavailable after pulling, rerun npm install / npm link --workspace=ai-wallpaper.

## Use

    wallpaper presets
    wallpaper
    wallpaper --preset minimal-abstract
    wallpaper --preset anime-girl
    wallpaper --preset abstract-girl --extra 'electric blue and coral, strong asymmetry'
    wallpaper --preset abstract-girl --extra 'warm neon' --extra 'tiny woman in the upper left'
    wallpaper 'an architectural abstraction inspired by folded paper'
    wallpaper --model flare --quality medium --complexity low
    wallpaper --model sunburst --quality high --size 2560x1600
    wallpaper --stream
    wallpaper --span
    wallpaper --no-apply
    wallpaper --dry-run --preset abstract-girl --extra 'ultra minimal'
    wallpaper history
    wallpaper restore 1
    wallpaper stats
    wallpaper doctor

- First interactive run asks for a preset. Subsequent runs remember the last selected preset. Non-interactive runs default to abstract-girl if no preset has been selected.
- Custom prompts and --extra do not overwrite the last selected preset. Additional directions constrain both concept and image generation, taking precedence over optional creative choices.
- Default model: gpt-image-2.6-sunburst; quality high, complexity medium, size 2560x1600. Select --model flare for faster exploration.
- By default, gpt-6-luna invents one concept on the first run. With history, one text request reviews the last 30 concepts for recurring visual choices and proposes three scenes within your prompt and --extra constraints. The CLI rejects recycled scenes and near copies, then prefers fewer shared visual choices, fewer recurring phrases and less word overlap outside the brief. Only the winning idea reaches the image model and history.
- Reviewing three proposals uses more output tokens. The CLI can try up to three batches if a review is malformed or all proposals are too similar. Custom AI_WALLPAPER_CONCEPT_MODEL overrides need structured output support (JSON Schema) when history is available. Use --no-concept to skip the paid text step.
- --stream saves up to two progressive previews in the output folder, then removes them on completion. Partial images incur additional tokens.
- Normally the same image is used for all monitors. --span opts into continuous GNOME multi-screen wallpaper.
- --dry-run prints the base prompt, skipping all API calls. A new concept is added only during a real run.
- Failures identify the stage (concept, image API, save, or wallpaper application). Retry is limited to temporary/network failures, with status and request ID.

## Animated wallpapers (experimental)

Create a key at https://fal.ai/dashboard/keys and set FAL_KEY in your shell.

    wallpaper --preset minimal-abstract --animated --no-apply
    wallpaper --preset minimal-abstract --animated
    wallpaper --preset minimal-abstract --animated --animation-extra 'slowly shifting light'

    wallpaper 'Matilda musical' --animated --animation-focus subject
    wallpaper --preset minimal-abstract --animated --animation-focus abstract

Animation prompts ask the video model to preserve the original softness, shading and texture throughout each loop. Veo 3.1 Lite also receives a negative prompt to discourage oversharpening, grain and invented detail. Preview both prompts with `wallpaper --animated --dry-run`. These are generation hints. The CLI applies no blur or other filter to the output.

Animation focus defaults to auto: animate visible main subjects first (natural hair, fabric, expressions or small gestures when appropriate), otherwise animate existing abstract or environmental elements. New floating overlays and unrelated particles are discouraged. Use --animation-focus subject, ambient or abstract to explicitly prioritize one type of motion. --animation-extra provides additional directions with priority over the default motion choices. These are prompt instructions, not guaranteed motion controls. Existing commands do not need to change.

The first command generates and saves the original JPEG and a silent 6-second, 1080p MP4 without changing the desktop. The same image is sent to fal as the start and end frame to encourage a loop; perfect continuity is not guaranteed. The generated image is sent to a third-party service. Video generation incurs additional fal charges; stats reports image costs only.

For GNOME Wayland, install Gnome Live Wallpaper (https://extensions.gnome.org/extension/9558/gnome-wallpaper-engine/) and mpv plus ffmpeg. The CLI imports the MP4 and matching JPEG into the extension gallery. Alternatively, install a compatible Hanabi extension (https://github.com/jeffshee/gnome-ext-hanabi). Gnome Live Wallpaper takes precedence if both are available. For COSMIC Wayland, install mpvpaper (https://github.com/GhostNaN/mpvpaper) and use a running systemd user session. The CLI enables the selected GNOME extension or starts its own mpvpaper service for all outputs. It disables its active video when switching back to a static image. Desktop integration and hardware decoding depend on the local compositor and packages.

Run wallpaper doctor to check configuration. --animated --dry-run skips paid requests. --span is not supported with animation. History includes the JPEG and MP4, and wallpaper restore reuses the saved video without paid requests. To see the first frame if animation fails, restore the JPEG-only history entry.

Use `--video-model veo` (Veo 3.1 Lite, default) or `--video-model ltx` (LTX 2.3 Fast). Both use the same JPEG for the first and last frame, 1080p, audio off and 6 seconds by default. Veo accepts 4, 6 or 8 seconds. LTX uses 25 FPS and accepts even durations from 6 to 20 seconds. Flags override FAL_VIDEO_MODEL and FAL_VIDEO_DURATION for this invocation only.

    wallpaper --animated --video-model ltx --video-duration 8
    wallpaper --animated --video-model veo --video-duration 4 --dry-run

### Trying other fal.ai models without rebuilding

Pass a full fal endpoint ID to `--video-model`. The built-in IDs select their usual settings. Other IDs use the LTX input format by default for backwards compatibility. For a different schema, supply the entire request body with `--video-input`. For example, preview a HappyWan request without making paid calls:

    wallpaper --animated --video-model alibaba/happy-wan/image-to-video --video-duration 6 \
      --video-input '{"start_image_url":"$image","end_image_url":"$image","prompt":"$prompt","duration":"$duration","resolution":"720p","audio":false}' --dry-run

Use single quotes in the shell. To reuse a saved JSON file, pass `--video-input "$(cat happywan.json)"`. Check the preview and the endpoint price before removing `--dry-run`.

The CLI replaces exact JSON values, including those in nested objects or arrays. `$image` is required and becomes a JPEG data URL. `$prompt` inserts the animation prompt with focus and extras. For the duration use `$duration` (number), `$durationString` (e.g. "6") or `$durationSeconds` (e.g. "6s"). Omit the duration flag for fixed-length endpoints. Custom bodies get no additional fields. Set audio and resolution explicitly where supported. The endpoint must accept data URLs via the fal queue and return an HTTPS URL at `video.url`. The CLI checks the template locally but only fal can validate the endpoint's schema. No automatic paid fallback, crossfade, reverse playback or upscale is applied.


## Custom presets

Create ~/.config/ai-wallpaper/presets.json (or use $XDG_CONFIG_HOME/ai-wallpaper/presets.json):

    {
      "graphic-poppies": {
        "description": "Bold botanical graphic art",
        "prompt": "Colorful minimalist poppy artwork with daring negative space and original silhouettes"
      }
    }

Custom presets supplement the ten built-ins; an equal name overrides the built-in. Validation errors identify the bad preset.

## Files, history and costs

- State/history: ~/.config/ai-wallpaper/state.json
- Preset overrides: ~/.config/ai-wallpaper/presets.json
- Generated images: ~/Pictures/GeneratedWallpapers (or $AI_WALLPAPER_OUTPUT_DIR)
- Full prompt, model, quality, size, new concept, token usage, file path and applied status are saved locally.
- wallpaper history lists the newest 20 outputs. wallpaper restore 1 reapplies the newest generated image.
- Images are never deleted automatically.
- wallpaper stats reports an approximate image API cost based on token usage breakdown. It excludes concept generation, retries and entries lacking usage data.

## Troubleshooting

    wallpaper doctor
    wallpaper --dry-run
    wallpaper --no-concept --model flare --quality low

A 401/403 often means a missing/invalid API key or no model access; 429 can mean rate limit or quota. Non-retryable errors fail immediately. A desktop application failure leaves the image and history intact.

The Android app is a separate implementation and is not changed here.

API guide: https://developers.openai.com/api/docs/guides/image-generation
