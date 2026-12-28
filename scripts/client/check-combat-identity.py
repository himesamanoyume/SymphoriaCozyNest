"""Offline check for the 1.0.0.30 client. Token matches are candidates, not proof of execution."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import struct

import pefile


MODULES = {
    'Assembly-CSharp': (0xDA76FC0, 228965, 62348, '068b9445bff8ba8f46e6ace6b7dd9132fa8ee86433fbc668a7d6dd39f13430b5'),
    'AzurFramework': (0xDACABE0, 1396, 33203, '8e4bbac9d15611a3dea19a285f4fb9ce10d8ace6ffbe4b1cad0d66d210613b52'),
}
WORLD = 'Lens.Gameplay.Modules.BigWorld.'
REQUIRED = [WORLD + 'FormulaUtility', 'Lens.Framework.Utility.CombatNumericalCalculationUtility',
            WORLD + 'DamageElement', WORLD + 'DamageElementBase', WORLD + 'DotDamageElement']


def check(ok, message):
    if not ok:
        raise ValueError(message)


def native(root):
    data = root / 'AzurPromilia_Data'
    version = json.loads((root / '_index/version').read_bytes())['version']
    check(version == '1.0.0.30', 'unknown game version')
    dll = root / 'GameAssembly.dll'
    meta = data / 'il2cpp_data/Metadata/global-metadata.dat'
    hashes = [sha256(f.read_bytes()).hexdigest() for f in (dll, meta)]
    check(hashes == ['a7ac36323cb2507028bab1bca56919dc474f1befeaa2a80ed5647a4cd63c2435',
                     'a6b9beb198fae6247fb0bb16f86d9e493142e6188badb333d85757c9e6f10cee'], 'client fingerprint mismatch')
    report = dict(version=version, fingerprints=hashes, modules={})
    tables = {}
    with pefile.PE(str(dll), fast_load=True) as pe:
        base = pe.OPTIONAL_HEADER.ImageBase
        directory = pe.OPTIONAL_HEADER.DATA_DIRECTORY[3]
        starts = {start for start, _, _ in struct.iter_unpack('<III', pe.get_data(directory.VirtualAddress, directory.Size))}
        code, = [s for s in pe.sections if s.Name.rstrip(b'\0') == b'il2cpp']
        for image, (descriptor, total, first, digest) in MODULES.items():
            mv = (data / 'StreamingAssets/OriginalMetaVersions' / (image + '.mv.bytes')).read_bytes()
            check(sha256(mv).hexdigest() == digest and mv[:4] == b'CPMV', image + ' version index')
            k = 16 + 8 * struct.unpack_from('<I', mv, 12)[0]
            check(struct.unpack_from('<I', mv, k)[0] == total and len(mv) == k + 4 + 8 * total, 'version count')
            check(all(pair == (0, first+i) for i, pair in enumerate(struct.iter_unpack('<II', mv[k+4:]))), 'version order')
            name, count, ptr, size, adjustments = struct.unpack_from('<5Q', pe.__data__, descriptor)
            check(pe.get_string_at_rva(name-base) == (image+'.dll').encode() and count == total, 'module descriptor')
            offset = pe.get_offset_from_rva(ptr-base)
            slots = [p-base if p else 0 for p, in struct.iter_unpack('<Q', pe.get_data(ptr-base, total*8))]
            distinct = Counter(x for x in slots if x)
            check(all(code.VirtualAddress <= x < code.VirtualAddress + code.Misc_VirtualSize for x in distinct), 'non-code pointer')
            anchors = list(struct.iter_unpack('<QQ', pe.get_data(adjustments-base, size*16)))
            check(len({t for t, _ in anchors}) == size and all(0 < t-0x06000000 <= count and slots[t-0x06000001] and p-base in starts for t, p in anchors), 'adjustor tokens')
            report['modules'][image] = dict(offset=hex(offset), slots=total, populated=sum(distinct.values()),
                unique=len(distinct), boundaries=len(starts.intersection(distinct)), anchors=size)
            tables[image] = slots, distinct, starts
    return report, tables


def read_export(folder, tables):
    manifest = (folder / 'identity.tsv').read_bytes()
    header, *pages = manifest.decode().splitlines()
    tag, schema, state, total, count, issues, version = header.split('\t')
    check((tag, schema, state) == ('IDENTITY', '1', 'COMPLETE') and int(issues) == 0, 'incomplete export')
    check(len(pages) == int(total) == 39, 'page count')
    seen, owners, methods, absent = set(), set(), [], []
    for i, row in enumerate(pages, 1):
        tag, file, owner, status, n, missing, length = row.split('\t')
        check(tag == 'FILE' and file == f'type-{i:02}.tsv' and owner not in owners, 'invalid page identity')
        owners.add(owner)
        if i <= len(REQUIRED):
            check(owner == REQUIRED[i-1] and status == 'OK', 'required type absent')
        page = (folder / file).read_bytes()
        check(len(page) == int(length) and missing == '0', file + ' truncated')
        head, *body = page.decode().splitlines()
        check(head.split('\t') == ['PAGE','1',str(i),owner,status,n,missing], file + ' header')
        records = [s.split('\t') for s in body if s]
        if status == 'ABSENT':
            check(not records and n == '0', 'invalid absent type')
            absent.append(owner)
            continue
        check(status in ('OK','EMPTY') and (int(n)>0)==(status=='OK') and all(r[0] in ('TYPE','FIELD','METHOD','SIGNATURE') for r in records), 'unresolved type')
        typ, = [r for r in records if r[0] == 'TYPE']
        image = typ[1]
        check(image in tables and typ[2] == owner, 'assembly or declaring type mismatch')
        if status == 'EMPTY':
            check(typ[3]=='System.ValueType' or (owner=='Lens.Framework.Utility.IDamageElement' and not typ[3]), 'unexpected empty type')
        signatures = {tuple(r[1:3]) for r in records if r[0] == 'SIGNATURE'}
        rows = [r for r in records if r[0] == 'METHOD']
        check(len(rows) == int(n), 'method count')
        slots, distinct, starts = tables[image]
        for _, assembly, declared, token, name, kind, result, argc, *params in rows:
            index = int(token) - 0x06000001
            check(assembly == image and declared == owner and (name,kind) in signatures and len(params) == int(argc), 'method identity')
            check(0 <= index < len(slots) and (image,index) not in seen, 'invalid or duplicate token')
            seen.add((image,index))
            address = slots[index]
            reason = 'empty' if not address else 'shared' if distinct[address] > 1 else 'no-boundary' if address not in starts else 'candidate'
            methods.append(dict(image=image, owner=owner, name=name, kind=kind, returns=result, params=params,
                token=hex(int(token)), versionIndex=MODULES[image][2]+index, rva=hex(address) if address else None, status=reason))
    check(len(methods) == int(count) and manifest == (folder/'identity.tsv').read_bytes(), 'export changed')
    return dict(applicationVersion=version, absent=absent, methods=methods, statusCounts=dict(Counter(m['status'] for m in methods)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('client', type=Path)
    parser.add_argument('--export', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    report, tables = native(args.client)
    if args.export:
        report.update(read_export(args.export, tables))
    if args.output:
        with args.output.open('x', encoding='utf-8') as f:
            json.dump(report, f, indent=2, ensure_ascii=False)
    print({k:v for k,v in report.items() if k != 'methods'})
