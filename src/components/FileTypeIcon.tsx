/**
 * @file FileTypeIcon.tsx
 * @author Codex
 * @description File and programming language icons used by Explorer and tabs.
 */

import { Braces, FileImage, FileText } from 'lucide-react';
import {
  siC,
  siCplusplus,
  siDart,
  siGo,
  siGnubash,
  siJavascript,
  siKotlin,
  siLua,
  siPhp,
  siPython,
  siR,
  siRuby,
  siRust,
  siSharp,
  siSwift,
  siTypescript,
  siVuedotjs,
  type SimpleIcon,
} from 'simple-icons';
import { getLanguageId } from '../types';

const PROGRAMMING_LANGUAGES = new Set([
  'c',
  'cpp',
  'csharp',
  'dart',
  'go',
  'java',
  'javascript',
  'javascriptreact',
  'kotlin',
  'lua',
  'php',
  'powershell',
  'python',
  'r',
  'ruby',
  'rust',
  'shellscript',
  'sql',
  'swift',
  'typescript',
  'typescriptreact',
  'vue',
]);

const LANGUAGE_ICONS: Record<string, SimpleIcon> = {
  c: siC,
  cpp: siCplusplus,
  csharp: siSharp,
  dart: siDart,
  go: siGo,
  javascript: siJavascript,
  javascriptreact: siJavascript,
  kotlin: siKotlin,
  lua: siLua,
  php: siPhp,
  python: siPython,
  r: siR,
  ruby: siRuby,
  rust: siRust,
  shellscript: siGnubash,
  swift: siSwift,
  typescript: siTypescript,
  typescriptreact: siTypescript,
  vue: siVuedotjs,
};

export default function FileTypeIcon({
  path,
  className,
  size = 13,
}: {
  path: string;
  className?: string;
  size?: number;
}) {
  const language = getLanguageId(path);

  if (language === 'image') {
    return <FileImage className={className} size={size} strokeWidth={1.7} aria-hidden="true" />;
  }

  const simpleIcon = LANGUAGE_ICONS[language];
  if (simpleIcon) {
    return (
      <svg
        className={className}
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="var(--accent)"
        style={{ flexShrink: 0 }}
        aria-hidden="true"
      >
        <path d={simpleIcon.path} />
      </svg>
    );
  }

  const Icon = PROGRAMMING_LANGUAGES.has(language) ? Braces : FileText;
  return <Icon className={className} size={size} strokeWidth={1.7} aria-hidden="true" />;
}
