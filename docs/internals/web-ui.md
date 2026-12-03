# Web UI

## Primitives

Controls come from [`components/ui`](../../apps/web/src/components/ui).
[AGENTS.md](../../AGENTS.md#taste) says how to use and extend them.

Don't style a raw `<button>`, `<input>`, `<select>`, or `<textarea>` to look like a control a
primitive provides. Raw elements are right when the element isn't that control: semantic rows, tabs,
resize handles, swatches, editor surfaces, anything whose behavior or geometry differs by design.

## Styles

Style with Tailwind classes in the component that renders the element.

- Global CSS, in [`index.css`](../../apps/web/src/index.css) or any other stylesheet, is only for
  what classes on the owning component can't express: generated Markdown or imperative DOM, custom
  elements and shadow roots, animations, runtime theme variables, and browser or Electron
  integration.
- No `style={{ ... }}` or inline `<style>` for static values a class covers. Values computed at
  runtime are fine.
- Theme-only rules use `@variant dark` and `@variant light`, not `.dark` selectors.

## Composition

The composer banners are the reference.

- [`ComposerBanner.tsx`](../../apps/web/src/components/chat/ComposerBanner.tsx) exports one object
  of small slots. Slots own their classes, take `className`, and spread the rest of their props,
  merging classes with `cn`. Variants and density are props on `Root`. A slot that needs a control
  renders `Button`.
- [`ComposerBannerStack.tsx`](../../apps/web/src/components/chat/ComposerBannerStack.tsx) composes
  the slots and owns only stack behavior: priority, expand and collapse, dismiss transitions.
- Consumers are a few lines of slots, and the slots carry the styling:
  [`ComposerActivityStatus.tsx`](../../apps/web/src/components/chat/ComposerActivityStatus.tsx).

Build new UI the same way. Compose or extend a component instead of copying its markup and classes.
When a call site repeats a treatment another one already uses, make it a variant or a slot on the
shared component. A new composer banner or notice uses the `ComposerBanner` slots.

## Title bar

In the desktop app the window has no bar of its own: a route's top bar is the title bar, and the
native minimise, maximise and close buttons draw over its right edge (Windows and Linux; macOS puts
the traffic lights at the left). Start a route's top bar from
[`WorkspacePageHeader`](../../apps/web/src/components/WorkspacePageHeader.tsx) or
[`RouteSurfaceHeader`](../../apps/web/src/components/RouteSurface.tsx), which carry the whole
contract, and do not rebuild it. It is four things, and each one has been missed before:

- **The shared height** (`--workspace-topbar-height`). A fixed `h-12` drifts from the native buttons
  (40px), the sidebar header and the island, so controls sit off their centre line.
- **A drag region** in the desktop app. The window moves only where CSS opts in. A bar without one
  cannot be dragged, and any element in it that is not a button, input or link and takes a
  double-click (an inline-rename title) must be `[-webkit-app-region:no-drag]`, or the OS reads the
  double-click as "maximise".
- **The native-controls inset** (`wco:pr-(--workspace-native-controls-inset)`), so nothing sits under
  the native buttons.
- **The collapsed-sidebar inset**, so nothing sits under the sidebar toggle at the left.

Something that is not a route and still draws at the window's top right is a trap. `ChatView` pins
its panel toggles there with `position: fixed`, so a `ChatView` mounted inside another surface
(the canvas side chat) floats them over that surface's own controls. A hosted chat passes
`embedded`: no header row, no fixed toggles, no draft hero (its headline is page-sized). Fixed
chrome that belongs to the window belongs to a window-level owner.
