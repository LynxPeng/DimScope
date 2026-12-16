import {
  ArrowLeft, ArrowRight, Box, Blocks, Check, ChevronDown,
  CircleHelp, CodeXml, Copy, File, FilePlus2, FolderOpen, GitBranch,
  Hand, History, Home, Image, Import, Layers,
  Link2, Minus, MousePointer2, Orbit, PanelLeft, PanelRight,
  Play, Plus, Redo2, RotateCcw, Save, Scan,
  Settings2, SlidersHorizontal, SquareDashed, Trash2, Undo2, X,
  Presentation, Eye, Clock3,
} from 'lucide';

const icons = {
  ArrowLeft, ArrowRight, Box, Blocks, Check, ChevronDown,
  CircleHelp, CodeXml, Copy, File, FilePlus2, FolderOpen, GitBranch,
  Hand, History, Home, Image, Import, Layers,
  Link2, Minus, MousePointer2, Orbit, PanelLeft, PanelRight,
  Play, Plus, Redo2, RotateCcw, Save, Scan,
  Settings2, SlidersHorizontal, SquareDashed, Trash2, Undo2, X,
  Presentation, Eye, Clock3,
};
export type Icon = keyof typeof icons;

export function icon(name: Icon, size = 17) {
  const paths = icons[name].map(([tag, attrs]) => {
    const props = Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ');
    return `<${tag} ${props}/>`;
  });
  return `<svg aria-hidden="true" fill="none" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths.join('')}</svg>`;
}
export const logo =
  '<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><path fill="#1662df" d="M16 1 31 9 16 17 1 9Z"/><path fill="#18b2bb" d="M1 13 16 21 31 13V17L16 25 1 17Z"/><path fill="#28469a" d="M1 20 16 28 31 20V24L16 32 1 24Z"/></svg>';
