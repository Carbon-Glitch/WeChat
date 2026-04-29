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

all_imports = set()
for f in files:
    content = file_contents[f]
    all_imports.update(m.group(1) for m in static_import_re.finditer(content))
    all_imports.update(m.group(1) for m in dynamic_import_re.finditer(content))

resolved_to_file = {}
for f in files:
    rel = os.path.relpath(f, src_dir).replace('\\', '/')
    no_ext = rel
    if no_ext.endswith('.ts') or no_ext.endswith('.tsx'):
        no_ext = no_ext[:-3]
    resolved_to_file[rel] = f
    resolved_to_file[no_ext] = f
    resolved_to_file['./' + rel] = f
    resolved_to_file['./' + no_ext] = f
    resolved_to_file['../' + rel] = f
    resolved_to_file['../' + no_ext] = f

router_content = file_contents.get('apps/app/src/router.tsx', '')

unreferenced = []
for f in files:
    rel = os.path.relpath(f, src_dir).replace('\\', '/')
    base_name = os.path.splitext(os.path.basename(f))[0]
    file_name = os.path.basename(f)

    if file_name in entry_points:
        continue

    is_referenced = False
    for imp in all_imports:
        clean_imp = imp.rstrip('/')
        candidates = [clean_imp, clean_imp + '.ts', clean_imp + '.tsx', clean_imp + '/index.ts', clean_imp + '/index.tsx']
        for cand in candidates:
            if cand in resolved_to_file and resolved_to_file[cand] == f:
                is_referenced = True
                break
        if is_referenced:
            break

    if is_referenced:
        continue

    if base_name in router_content:
        is_referenced = True

    if not is_referenced:
        unreferenced.append(rel)

print('=== Potentially unreferenced files (' + str(len(unreferenced)) + ') ===')
for u in sorted(unreferenced):
    print(u)
