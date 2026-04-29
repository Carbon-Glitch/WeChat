import os, re

src_dir = 'apps/app/src'
files = []
for root, dirs, filenames in os.walk(src_dir):
    for f in filenames:
        if f.endswith('.ts') or f.endswith('.tsx'):
            files.append(os.path.join(root, f))

entry_points = {'main.tsx', 'main.ts', 'index.css', 'index.html', 'vite-env.d.ts'}

file_contents = {}
for f in files:
    with open(f, 'r', encoding='utf-8') as fh:
        file_contents[f] = fh.read()

static_import_re = re.compile(r"from\s+['\"]([.][^'\"]+)['\"]")
dynamic_import_re = re.compile(r"import\s*\(['\"]([.][^'\"]+)['\"]\)")

# For each file, record its imports
file_imports = {}
for f in files:
    content = file_contents[f]
    imports = set()
    imports.update(m.group(1) for m in static_import_re.finditer(content))
    imports.update(m.group(1) for m in dynamic_import_re.finditer(content))
    file_imports[f] = imports

# Build resolved path map from src_dir perspective
resolved_to_file = {}
for f in files:
    rel = os.path.relpath(f, src_dir).replace('\\', '/')
    no_ext = rel
    if no_ext.endswith('.ts') or no_ext.endswith('.tsx'):
        no_ext = no_ext[:-3]
    resolved_to_file[rel] = f
    resolved_to_file[no_ext] = f

router_content = file_contents.get('apps/app/src/router.tsx', '')

# Check which files are referenced
referenced = set()

for f in files:
    for imp in file_imports[f]:
        # Resolve import relative to importing file's directory
        importing_dir = os.path.dirname(f)
        resolved = os.path.normpath(os.path.join(importing_dir, imp)).replace('\\', '/')
        
        # Try various extensions and index files
        candidates = [resolved, resolved + '.ts', resolved + '.tsx', resolved + '/index.ts', resolved + '/index.tsx']
        for cand in candidates:
            # Make candidate relative to src_dir
            if cand.startswith(src_dir.replace('\\', '/') + '/'):
                cand_rel = cand[len(src_dir)+1:]
            else:
                cand_rel = cand
            if cand_rel in resolved_to_file:
                referenced.add(resolved_to_file[cand_rel])

# Also mark files referenced by router.tsx string match
for f in files:
    base_name = os.path.splitext(os.path.basename(f))[0]
    if base_name in router_content:
        referenced.add(f)

unreferenced = []
for f in files:
    file_name = os.path.basename(f)
    if file_name in entry_points:
        continue
    if f not in referenced:
        unreferenced.append(os.path.relpath(f, src_dir).replace('\\', '/'))

print('=== Potentially unreferenced files (' + str(len(unreferenced)) + ') ===')
for u in sorted(unreferenced):
    print(u)
