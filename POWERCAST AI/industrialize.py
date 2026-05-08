import os
import re

def rewrite_industrial_classes(directory):
    replacements = [
        # Kill all rounded corners
        (r'\brounded-(sm|md|lg|xl|2xl|3xl|full)\b', 'rounded-none'),
        (r'\brounded\b', 'rounded-none'),
        
        # Make padding tighter for denser UI
        (r'\bpx-4 py-2\b', 'px-3 py-1.5'),
        (r'\bpx-6 py-3\b', 'px-4 py-2'),
        
        # Replace soft neu-inset with harsh terminal inset
        (r'\bneu-inset\b', 'bg-[var(--surface-elevated)] border border-[var(--border-default)]'),
        
        # Replace neu-flat with glass-panel
        (r'\bneu-flat\b', 'glass-panel border border-[var(--border-default)]'),
        
        # Make text more technical
        (r'\btext-sm\b', 'text-[10px] font-black uppercase tracking-[0.2em]'),
        (r'\btext-xs\b', 'text-[9px] font-black uppercase tracking-[0.1em]'),
        
        # Make large numbers monospace
        (r'\btext-2xl\b', 'text-xl data-mono'),
        (r'\btext-3xl\b', 'text-2xl data-mono'),
        (r'\btext-4xl\b', 'text-3xl data-mono'),
        
        # Fix legacy syntax introduced by regex
        (r'\[var\(\(--([a-zA-Z0-9_-]+)\)\)\]', r'(--\1)')
    ]

    for root, _, files in os.walk(directory):
        for file in files:
            if not file.endswith('.tsx'):
                continue
            
            filepath = os.path.join(root, file)
            with open(filepath, 'r', encoding='utf-8') as f:
                content = f.read()

            original = content
            for pattern, repl in replacements:
                content = re.sub(pattern, repl, content)

            if content != original:
                with open(filepath, 'w', encoding='utf-8') as f:
                    f.write(content)
                print(f"Industrialized: {filepath}")

rewrite_industrial_classes('components')
