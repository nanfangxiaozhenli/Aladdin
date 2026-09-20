import style0 from "./style.css?inline";
import style1 from "./ui/dialog-shell.css?inline";
import style2 from "./ui/floor-panel.css?inline";
import style3 from "./ui/curve-editor.css?inline";
import style4 from "./ui/application-menu.css?inline";
import style5 from "./ui/scene-reuse-panel.css?inline";
import style6 from "./ui/color-palette.css?inline";
import style7 from "./ui/settings-panel.css?inline";
import style8 from "./ui/workspace-shell.css?inline";
import style9 from "./ui/scene-sequence-panel.css?inline";
import style10 from "./ui/model-control.css?inline";
import style11 from "./ui/video-panel.css?inline";
import style12 from "./ui/resource-recovery-panel.css?inline";
import style13 from "./ui/fixed-zones.css?inline";
import style14 from "./ui/spatial-panel.css?inline";
import style15 from "./ui/path-surface-panel.css?inline";
import style16 from "./ui/user-motion-panel.css?inline";
import style17 from "./ui/camera-effects-panel.css?inline";
import style18 from "./ui/production-panel.css?inline";
import style19 from "./ui/timeline-selection.css?inline";
import style20 from "./ui/contact-anchor-editor.css?inline";
import style21 from "./ui/asset-browser.css?inline";
import style22 from "./ui/rig-editor.css?inline";
import style23 from "./ui/responsive-panels.css?inline";
import style24 from "./ui/native-animation-editor.css?inline";
import style25 from "./ui/resource-panel.css?inline";
import style26 from "./ui/surface-panel.css?inline";
const sourceStyles = [style0, style1, style2, style3, style4, style5, style6, style7, style8, style9, style10, style11, style12, style13, style14, style15, style16, style17, style18, style19, style20, style21, style22, style23, style24, style25, style26].join("\n");
const neutralTokens = new Map<string, number>();
// Source grays were tuned only for dark surfaces. Text uses the host's semantic ink;
// surface colors retain their relative depth instead of inverting text into pale gray.
const readableStyles = sourceStyles.replace(/([;{])color:\s*#([a-f\d]{6}|[a-f\d]{3})(?![a-f\d])/gi, (value, prefix: string, hex: string) => {
    const expanded = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
    const [r, g, b] = [0, 2, 4].map(offset => parseInt(expanded.slice(offset, offset + 2), 16));
    return r === g && r === b ? `${prefix}color:var(${r >= 200 ? '--director-ink' : '--director-muted'})` : value;
});
const themedStyles = readableStyles.replace(/#([a-f\d]{6}|[a-f\d]{3})(?![a-f\d])/gi, (color, hex: string) => {
    const expanded = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
    const [r, g, b] = [0, 2, 4].map(offset => parseInt(expanded.slice(offset, offset + 2), 16));
    if (r !== g || r !== b) return color;
    neutralTokens.set(`--director-neutral-${r}`, r);
    return `var(--director-neutral-${r})`;
});
const palette = (light: boolean) => [...neutralTokens].map(([name, value]) => `${name}:rgb(${Array(3).fill(light ? 255 - value : value).join(' ')})`).join(';');
export const styles = `:host{${palette(false)};--director-ink:var(--foreground);--director-muted:color-mix(in srgb,var(--foreground) 85%,var(--background));--director-primary-bg:var(--primary);--director-primary-text:var(--primary-foreground)}:host([data-theme="light"]){${palette(true)}}\n${themedStyles}\n
:host([data-theme="light"]) select{color-scheme:light}
input::placeholder,textarea::placeholder{color:var(--director-muted);opacity:1}
.primary,.primary:hover,.logo{background:var(--director-primary-bg);color:var(--director-primary-text);border-color:var(--director-primary-bg)}
.danger{color:var(--destructive)}
#stage-hint,#room-badge{color:var(--color-neutral-100)}
.dimmed .object-name{opacity:1;color:var(--director-muted)}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--ring);outline-offset:2px}
`;
