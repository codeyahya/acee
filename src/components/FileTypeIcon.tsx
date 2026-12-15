import { Braces, FileText } from 'lucide-react';
import { getLanguageId } from '../types';

const PROGRAMMING_LANGUAGES = new Set([
  'c',
  'cpp',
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

export default function FileTypeIcon({
  path,
  className,
  size = 14,
}: {
  path: string;
  className?: string;
  size?: number;
}) {
  const Icon = PROGRAMMING_LANGUAGES.has(getLanguageId(path)) ? Braces : FileText;
  return <Icon className={className} size={size} strokeWidth={1.7} aria-hidden="true" />;
}
