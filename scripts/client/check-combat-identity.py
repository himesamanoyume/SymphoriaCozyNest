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


def verify_framework(root, methods, tables):
    """Verify only the local sequence on the pinned build. Other types can move independently."""
    from capstone import Cs, CS_ARCH_X86, CS_MODE_64
    from capstone.x86 import X86_OP_IMM
    cs = Cs(CS_ARCH_X86, CS_MODE_64)
    cs.detail = True
    rows = [m for m in methods if m['owner']=='Lens.Framework.Utility.CombatNumericalCalculationUtility']
    slots, _, starts = tables['AzurFramework']
    check(len(rows)==217 and all(int(r['token'],16)==0x06000251+i for i,r in enumerate(rows)), 'framework method sequence')
    check(all(rows[i]['name'].startswith('get_') and rows[i+1]['name']=='set_'+rows[i]['name'][4:] for i in range(0,178,2)), 'accessor sequence')
    with pefile.PE(str(root/'GameAssembly.dll'), fast_load=True) as pe:
        def instructions(start, size):
            return list(cs.disasm(pe.get_data(start,size),start))

        def calls(start, size):
            return {i.operands[0].imm for i in instructions(start,size) if i.mnemonic=='call' and i.operands[0].type==X86_OP_IMM}

        # Match a dispatcher followed by its five separately called outputs, in declaration order.
        matches=[]
        dispatch=next(i for i,x in enumerate(rows) if x['name']=='GetOutput')
        for pos, address in enumerate(slots):
            if not address or pos<dispatch or pos+5>=len(slots):
                continue
            children=set(slots[pos+1:pos+6])
            if len(children)==5 and 0 not in children and children<=calls(address,0x600):
                matches.append(pos-dispatch)
        check(matches==[755], f'ambiguous dispatcher: {matches}')
        start=matches[0]
        mapping={x['name']:slots[start+i] for i,x in enumerate(rows) if x['name'].startswith(('GetOutput','get_'))}
        check(mapping['GetOutputDamage']==0x68c92b0 and mapping['GetOutputRealDamage']==0x68cd9f0,'output position')
        fields={'DamageType_StackOverLimit':0x5c,'DEF':0x68,'PIERCING':0x70,'PERPIERCING':0x78,
                 'CRI':0x80,'CRI_DMG':0x84,'CRI_DEFENSE':0x88,'CRI_SUFFERDMGDOWN':0x8c,'MASTERY_INC':0x114,'LEECH':0xe0,
                 'SHOOT_DMGUP':0x90,'SUFFER_DMGDOWN':0x94,'SHOOT_HEALUP':0x98,'SUFFER_HEALUP':0x9c,
                'WP_BREAK_DMGUP':0xb8,'WP_BREAK_DIRECT_DMGUP':0xbc,'ETag_System':0x180,
                'RESTRAINT_DAMAGE_RATE':0x11c,'BE_RESTRAINT_DAMAGE_RATE':0x120,
                'MASTERY':0xe4,'MASTERY_CONSTANT':0x170,'MASTERY_CONSTANT_1':0x174}
        for field, offset in fields.items():
            a=mapping['get_'+field]
            check(a in starts and any(i.mnemonic.startswith('mov') and i.disp==offset for i in instructions(a,125)),field)
        # Windows unwind entries split the fallback calculation from the method prologue.
        check(any(i.mnemonic=='je' and i.operands[0].imm==0x68c947c for i in instructions(0x68c92b0,460)), 'fallback branch')
        body=calls(0x68c947c,8548)
        check({0x68c4c80,0x68c4c00,0x189aa00,0xedb0,0x68d58b0}<=body,'damage helpers')
        check({0x68c4c80,0x68c4c00}<=calls(0x68ce04f,0xc0),'real damage mastery')
        for address, offset in [(0x68c4cea,0xe4),(0x68c4c6a,0x174),(0x189aa6a,0x5c),(0x68ca8a0,0x170)]:
            check(instructions(address,10)[0].disp==offset,'inlined property')
        for address, op in [(0x68ca7cf,'divss'),(0x68ca938,'divss'),(0x68caa4b,'divss'),(0x68ce0e4,'divss'),(0xedea,'test')]:
            check(instructions(address,10)[0].mnemonic==op,'formula instruction')
        check(struct.unpack('<d',pe.get_data(0xd4ebb80,8))[0]==0.5,'round midpoint')
        check(0xedb0 in calls(0x68d040f,14) and 0x17168a0 in calls(0x68d62ef,12),'weakness rounding calls')
        def operation(address, mnemonic, operands):
            op=instructions(address,15)[0]
            check((op.mnemonic,op.op_str)==(mnemonic,operands),hex(address)+' '+mnemonic)

        # Leech is a separate path. Slot 9 is an explicit ratio or a negative sentinel.
        check(rows[197]['name']=='LeechHp' and slots[start+197]==0x68d2810 and rows[198]['name']=='Rebound' and
              slots[start+198]==0x68d4020 and rows[206]['name']=='ChangeHP' and slots[start+206]==0x68c7d40,'leech method group')
        for addr,op,args in [
            (0x68cafdc,'call','0xedb0'),(0x68cafec,'mov','dword ptr [rsp + 0x74], eax'),
            (0x68cb03d,'call','0x68d4920'),(0x68cb0af,'call','0x68d4aa0'),(0x68cc457,'movd','xmm0, dword ptr [rsp + 0x74]'),
            (0x68cc471,'cvtdq2ps','xmm0, xmm0'),(0x68cc477,'movss','dword ptr [rsp + 0x28], xmm0'),
            (0x68cc482,'call','0x68d2810'),(0x68cc4b2,'call','0x68d4020'),(0x68cf9be,'call','0x68d2810'),
            (0x68d2960,'mov','ecx, 9'),(0x68d2968,'call','0x3d60'),(0x68d2987,'comiss','xmm9, xmm8'),
            (0x68d298b,'jbe','0x68d2a27'),(0x68d2a03,'mov','eax, dword ptr [rcx + 0xe0]'),
            (0x68d2a1e,'call','0x68d1210'),(0x68d2a27,'ucomiss','xmm8, xmm9'),(0x68d2a2d,'jne','0x68d2a54'),
            (0x68d2a4f,'jmp','0x68d3108'),(0x68d2a60,'mulss','xmm0, dword ptr [rbp + 0x77]'),(0x68d2a65,'maxss','xmm7, xmm0'),
            (0x68d2aff,'cvttss2si','edx, xmm7'),(0x68d2b09,'call','0x68c9070'),(0x68d2b61,'cvttss2si','eax, xmm7'),
            (0x68d2bb1,'call','0x68c7d40'),(0x68c7dfc,'cvttss2si','eax, xmm6')]:operation(addr,op,args)
        for addr,value in [(0x68d297e,10000),(0x68d2a54,1)]:
            i=instructions(addr,15)[0]
            check(struct.unpack('<f',pe.get_data(addr+i.size+i.disp,4))[0]==value,'leech constants')
        # Ordinary healing skips these two terms for ETag_System. The talent multiplier is not inferred here.
        check(mapping['GetOutputHeal']==0x68cc590 and instructions(0x68cc8a2,10)[0].disp==0x180,'system heal tag')
        operation(0x68cc9fd,'maxss','xmm11, xmm8')
        operation(0x68ccac1,'jne','0x68ccb36')
        for address, offset in [(0x68ccad2,0x98),(0x68ccafa,0x9c),(0x68cad95,0xb8),(0x68cae69,0xbc),
                                (0x68ce20e,0xb8),(0x68ce279,0xbc)]:
            target,=calls(address,5)
            check(any(op.disp==offset and op.mnemonic=='mov' for op in instructions(target,125)),hex(address)+' attribute')
        operation(0x68ccb23,'addss','xmm6, xmm8')
        operation(0x68ccb2b,'addss','xmm7, xmm6')
        operation(0x68ccb2f,'mulss','xmm7, xmm11')
        operation(0x68ccc5d,'call','0xedb0')
        operation(0x68c9a61,'comiss','xmm10, xmm8')
        operation(0x68cde6d,'maxss','xmm6, xmm8')
        operation(0x68ca94b,'mulss','xmm6, xmm10')
        # Separate rounding after each single-precision operation, then widen for integer rounding.
        for addr,op,args in [(0x68ca7d4,'mulss','xmm9, dword ptr [rbp - 0x44]'),
                             (0x68ca901,'addss','xmm6, xmm8'),(0x68ca906,'subss','xmm6, xmm12'),
                             (0x68ca918,'addss','xmm0, xmm8'),(0x68ca91d,'subss','xmm0, xmm14'),
                             (0x68ca92a,'mulss','xmm6, xmm9'),(0x68ca92f,'mulss','xmm6, xmm0'),
                             (0x68ca942,'mulss','xmm6, xmm0'),(0x68caa66,'mulss','xmm6, xmm9'),
                             (0x68caa7e,'mulss','xmm6, dword ptr [rbp - 0x80]'),
                             (0x68caccd,'mulss','xmm9, xmm6'),(0x68cafd8,'cvtss2sd','xmm0, xmm6')]:
            operation(addr,op,args)
        operation(0x68cacd2,'comiss','xmm9, xmm8')
        operation(0x68cacd8,'movaps','xmm9, xmm8')
        operation(0x68cad78,'je','0x68cae94')
        operation(0x68cae3c,'mulss','xmm6, xmm0')
        operation(0x68cae50,'je','0x68cae94')
        operation(0x68cae90,'mulss','xmm6, xmm1')
        # Match the three gameplay call sites and their neighbours independently. The offsets
        # below are local to these groups; even within BaseElement the order changes.
        main=tables['Assembly-CSharp'][0]
        gameplay={}
        def locate(owner, name, delta, address):
            method,=[x for x in methods if x['owner']==WORLD+owner and x['name']==name]
            index=int(method['token'],16)-0x06000001-delta
            check(0<=index<len(main) and main[index]==address and address in starts, owner+'.'+name)
            gameplay[owner+'.'+name]=hex(address)

        locate('FormulaUtility','Calculate',207,0x2042e00)
        for method,entry in zip([m for m in methods if m['owner']==WORLD+'FormulaUtility' and m['name']=='Restraint'],
                                [0x2044830,0x2044aa0],strict=True):
            check(main[int(method['token'],16)-0x06000001-207]==entry and entry in starts,'Restraint overload')
            gameplay['FormulaUtility.Restraint('+method['params'][0]+')']=hex(entry)
        operation(0x68d48f1,'mov','ecx, 8')
        operation(0x68d4901,'call','0x5419b0')
        operation(0x68caa9a,'call','0x68d4860')
        operation(0x1e0f2f0,'call','0x1d9f810')
        operation(0x1e0f303,'call','0x3e494a0')
        operation(0x1e0f3ed,'call','0x1830c80')
        operation(0x1e0f3fd,'divss','xmm0, xmm7')
        operation(0x1e0f401,'addss','xmm6, xmm0')
        for site in (0x204499b,0x2044ba7,0x2044be5,0x2044c32):operation(site,'call','0x3e494a0')
        operation(0x3e49503,'jmp','0x3e4a4b0')
        operation(0x3e49512,'jmp','0x3e4abe0')
        operation(0x3e4a564,'mov','r8d, 0xd')
        operation(0x3e4ac94,'mov','r8d, 0xc')
        operation(0x1d9f8c1,'xor','al, al')
        for addr in (0x2044a47,0x2044c99):operation(addr,'call','0x1830c80')
        operation(0x1830d18,'shl','eax, cl')
        operation(0x1830d1a,'test','edx, eax')
        check(struct.unpack('<f',pe.get_data(0x20449b6+instructions(0x20449ae,8)[0].disp,4))[0]==10000,'restraint denominator')
        for addr in (0x2044a57,0x2044ca9):
            operation(addr,'divss','xmm0, xmm7')
            operation(addr+4,'addss','xmm6, xmm0')
        operation(0x1e06992,'mov','dword ptr [rax + 0x11c], 0xe8')
        operation(0x1e06a04,'mov','dword ptr [rax + 0x120], 0xe9')
        operation(0x68cab08,'comiss','xmm9, xmm7')
        operation(0x68cab1a,'jbe','0x68cacc3')
        operation(0x68cab95,'mov','eax, dword ptr [rcx + 0x11c]')
        operation(0x68cabb0,'call','0x68d1210')
        operation(0x68cac24,'mov','ebx, dword ptr [rax + 0x120]')
        operation(0x68cacb0,'call','0x56ca50')
        operation(0x68cacbe,'addss','xmm13, xmm11')
        operation(0x68cacc3,'addss','xmm9, xmm8')
        operation(0x68cacc8,'addss','xmm9, xmm13')
        operation(0x20430eb,'call','0x68c7aa0')
        for owner, name, entry, site in [('DamageElement','Execute',0x190b800,0x190bb7c),
                                         ('DotDamageElement','ExecuteDamage',0x1912eb0,0x1913197),
                                         ('DotDamageElement','ExecuteEndDamage',0x19133d0,0x19136ad)]:
            locate(owner,name,132,entry)
            operation(site,'call',hex(mapping['GetOutput']))
        locate('DamageElementBase','ExecuteKnock',132,0x1908800)
        locate('DamageElementBase','PlayHitEffect',132,0x19095f0)
        for direct, periodic, target in [(0x190bfba,0x191334d,0x1908800),(0x190c02f,0x1913357,0x19095f0)]:
            for site in (direct,periodic): operation(site,'call',hex(target))
        locate('DotDamageElement','OnUpdate',132,0x1913e70)
        locate('DotDamageElement','Execute',132,0x19138d0)
        locate('DotDamageElement','Combine',132,0x1912bc0)
        locate('DotDamageElement','Parse',132,0x1914140)
        locate('DotDamageElement','SetExecuteCount',132,0x1914470)
        locate('DotDamageElement','OnInitTotalTime',132,0x1913ce0)
        locate('DamageElementBase','CreateCriticalRandom',132,0x19082d0)
        # Integer Range(0,10000), stored on the element. GetOutput forwards the sample unchanged.
        operation(0x190834e,'mov','dword ptr [rbx + 0x2d4], 0')
        operation(0x19083ba,'mov','ecx, 0x960')
        operation(0x19083bf,'bt','ecx, eax')
        operation(0x19083c2,'jb','0x1908311')
        operation(0x19083cb,'mov','edx, 0x2710')
        operation(0x19083d0,'xor','ecx, ecx')
        operation(0x19083d2,'call','0x2076e20')
        operation(0x2076e7a,'jmp','0xcfecc10')
        name=instructions(0xcfecc2a,7)[0]
        check(name.mnemonic=='lea' and pe.get_string_at_rva(0xcfecc31+name.disp)==b'UnityEngine.Random::RandomRangeInt(System.Int32,System.Int32)','integer critical roll')
        operation(0x19083e4,'jmp','0x18fbff0')
        operation(0x18fc03f,'mov','dword ptr [rdi + 0x2d4], ebx')
        for read,write in [(0x190bac7,0x190bb58),(0x1913122,0x1913184),(0x1913657,0x191369a)]:
            operation(read,'mov','esi, dword ptr [rbx + 0x2d4]')
            operation(write,'mov','dword ptr [rsp + 0x30], esi')
        operation(0x68d0e07,'mov','eax, dword ptr [rsp + 0xd0]')
        operation(0x68d0e11,'mov','dword ptr [rsp + 0x30], eax')
        operation(0x68d0e25,'call','0x68c92b0')
        # DamageType 9 uses the ordinary path, including the roll on each pulse and end damage.
        damage_types={'Real':6,'Dummy':13,'Heal':5,'Weakness':8,'Shield':11,'StackOverLimit':10,'RangePhysical':2}
        for index,(label,value) in enumerate(damage_types.items()):
            offset=0x48+4*index
            operation(0x1e06ae8+0x6f*index,'mov',f'dword ptr [rax + {hex(offset)}], {hex(value) if value>=10 else value}')
            check(any(i.mnemonic=='mov' and i.disp==offset for i in instructions(mapping['get_DamageType_'+label],125)),label)
        for addr,op,args in [(0x19083ab,'mov','ecx, 3'),(0x19083b5,'cmp','eax, 0xb'),(0x191318f,'mov','rdx, rbx'),
            (0x19136a5,'mov','rdx, rbx'),(0x68d0a77,'mov','r14, rdx'),(0x68d0bd9,'mov','ecx, 4'),(0x68d0bde,'mov','r8, r14'),
            (0x68d0c25,'call','0x68c4a00'),(0x68c4a6a,'mov','eax, dword ptr [rax + 0x48]'),(0x68d0c2d,'je','0x68d1014'),
            (0x68d0c5e,'call','0x68c4980'),(0x68c49ea,'mov','eax, dword ptr [rax + 0x4c]'),(0x68d0c66,'je','0x68d1014'),
            (0x68d0cf5,'mov','eax, dword ptr [rcx + 0x50]'),(0x68d0cfb,'je','0x68d0fcb'),(0x68d0d2c,'call','0x68c4a80'),
            (0x68c4aea,'mov','eax, dword ptr [rax + 0x54]'),(0x68d0d34,'je','0x68d0e7f'),(0x68d0dd3,'mov','eax, dword ptr [rax + 0x58]'),
            (0x68d0dd8,'je','0x68d0e32'),(0x68d0e0e,'mov','rdx, r14'),(0x68c92d4,'mov','rsi, rdx'),(0x68c9558,'mov','ecx, 4'),
            (0x68c955d,'mov','r8, rsi'),(0x68c956a,'mov','r12, rax'),(0x68c9e69,'mov','r8, r12'),(0x68c9e8a,'call','0x189aa00'),
            (0x68c9e91,'je','0x68c9f08'),(0x68c9e9a,'mov','byte ptr [rbp + 0xf0], 1'),(0x68ca8f4,'call','0x189aa00'),
            (0x68ca8fb,'je','0x68ca955'),(0x68ca94b,'mulss','xmm6, xmm10')]: operation(addr,op,args)
        for sites in [(0x68d0bd2,0x68c9551),(0x68d0bf2,0x68d0c33,0x68d0c6c,0x68d0d01,0x68d0d3a,0x68c9e60,0x68ca8ca)]:
            check(len({a+7+instructions(a,7)[0].disp for a in sites})==1,'shared damage type interface')
        operation(0x68c9d16,'mov','eax, dword ptr [rax + 0x80]')
        operation(0x68c9da3,'mov','ebx, dword ptr [rax + 0x88]')
        operation(0x68c9e53,'subss','xmm0, xmm2')
        operation(0x68c9e5a,'jbe','0x68c9f08')
        operation(0x68c46ea,'mov','eax, dword ptr [rax + 0x84]')
        operation(0x68c476a,'mov','eax, dword ptr [rax + 0x8c]')
        operation(0x68c9efd,'subss','xmm10, xmm6')
        operation(0x68c9f02,'comiss','xmm8, xmm10')
        operation(0x68ca9d5,'mov','eax, dword ptr [rcx + 0x114]')
        for load,compare in [(0x68c9e3d,0x68c9e57),(0x68ca9f5,0x68caa05)]:
            operation(load,'movd','xmm1, dword ptr [rbp + 0x120]')
            operation(compare,'comiss','xmm0, xmm1')
        operation(0x68caa08,'jbe','0x68caa1b')
        operation(0x68caa0a,'mov','ebx, 2')
        locate('DotDamageElement','IsBlockedByImmuneElement',132,0x1913a20)
        operation(0x191392e,'cmp','byte ptr [rbx + 0x334], 0')
        operation(0x1913959,'jmp','0x1912eb0')
        operation(0x1913ff8,'setg','al')
        operation(0x1914058,'inc','dword ptr [rsi + 0x33c]')
        for site,target in [(0x1914063,0x19082d0),(0x191406d,0x1913a20),(0x19140a0,0x1912eb0),
                            (0x19140eb,0x19082d0),(0x19140f5,0x1913a20),(0x1914128,0x19133d0)]:
            operation(site,'call',hex(target))
        locate('BaseElement','DoSnapshot',137,0x18b2680)
        locate('BaseElement','TrySnapshot',137,0x18ba610)
        locate('BaseElement','RemoveSnapShot',137,0x18b8f70)
        for name,entry in [('get_p_attackerData',0x18bc0d0),('get_p_executeData',0x18bc2a0),('get_p_sourceData',0x18bc420),
                           ('get_snapshot',0x18bc760),('get_snapshotKey',0x18bc710),('get_inheritSnapshot',0x18bbc00),
                           ('ExecuteEffect',0x18b2810),('InitEffect',0x18b5a40),('Execute',0x18b37a0)]:
            locate('BaseElement',name,134,entry)
        for i,(name,entry,site,fetch,read) in enumerate([
            ('Attacker',0x18b69d0,0x18b2765,0x18b276d,0x18bc0d0),('Executor',0x18b6a50,0x18b27ae,0x18b27b6,0x18bc2a0),
            ('Source',0x18b6ad0,0x18b2789,0x18b2791,0x18bc420),('SourcePlayer',0x18b6b50,0x18b27d3,0x18b27db,0x18bc420)]):
            locate('BaseElement','Lens.Framework.Utility.IFormulaElement.Get'+name+'EntityID',137,entry)
            operation(entry+0x6a,'mov',f'eax, dword ptr [rbx + {hex(72+i*4)}]')
            operation(site,'mov',f'ebx, dword ptr [rdi + {hex(72+i*4)}]')
            operation(fetch,'call',hex(read))
        operation(0x18b26f5,'movzx','eax, byte ptr [rdi + 0x188]')
        operation(0x18b2742,'movzx','eax, byte ptr [rdi + 0x198]')
        operation(0x18b274b,'jne','0x18b2765')
        operation(0x18ba6d8,'mov','rax, qword ptr [rdi + 0x190]')
        operation(0x18b33fc,'call','0x18b2680')
        operation(0x18b357a,'call','0x18b5a40')
        locate('SnapshotPropertyManager','HasSnapshot',199,0x1fb8200)
        locate('SnapshotPropertyManager','AddSnapshot',199,0x1fb60f0)
        locate('SnapshotPropertyManager','RemoveSnapShot',199,0x1fb8430)
        operation(0x190b914,'call','0x18b2680')
        for site in (0x18b2784,0x18b27a9,0x18b27ce,0x18b27f3): operation(site,'call','0x18ba610')
        operation(0x18ba6ef,'call','0x1fb8200')
        operation(0x18ba72a,'call','0x1fb60f0')
        for site in (0x18b9040,0x18b907b,0x18b90b2,0x18b90e9): operation(site,'call','0x1fb8430')
        # Trigger condition selectors, not skill player indices. Each reads the trigger context.
        locate('TriggerElement','CheckCondition',138,0x1951e70)
        locate('TriggerElement','CanTriggerCondition',137,0x19518a0)
        locate('TriggerElement','TriggerEventElementHandler',137,0x1956f40)
        locate('TriggerElement','Combine',135,0x1952b60)
        locate('TriggerElement','OnUpdate',135,0x1955bc0)
        locate('TriggerElement','Parse',135,0x19562a0)
        locate('TriggerElement','InitializeHandlers',137,0x1954b60)
        # TimeTriggerHandler uses elapsed duration, not delta. The config byte at bodySize-5
        # only enables an early first test for type 0. Each update tests a single ordinal.
        for site,op,args in [
            (0x19564d1,'call','0x3db7790'),(0x3db77d6,'mov','edx, 0xdd'),(0x19564d8,'jne','0x19564df'),
            (0x19564e9,'call','0x3db7c90'),(0x19564ee,'test','eax, eax'),(0x19564f0,'sete','dil'),
            (0x1956536,'mov','byte ptr [rsi + 0xa0], dil'),(0x195654e,'call','0x1950310'),
            (0x195037c,'call','0x3db7c90'),(0x19503c3,'mov','dword ptr [rdi + 0x28], ebx'),
            (0x19504a4,'call','0x3db7ab0'),(0x19504e3,'mov','dword ptr [rdi + 0x38], ebx'),
            (0x19504ec,'call','0x3db7b10'),(0x195052b,'mov','dword ptr [rdi + 0x3c], ebx'),
            (0x1950a9d,'mov','ebx, dword ptr [rdi + 0x3c]'),(0x1950ac0,'mov','ecx, 0x3e8'),
            (0x1950ad6,'call','0x181f3e0'),(0x1950ae4,'call','0x1936810'),(0x1936861,'mov','qword ptr [rdi + 0x88], rbx'),
            (0x1956651,'call','0x1954b60'),(0x1954d69,'mov','rcx, qword ptr [rdi + 0x240]'),(0x1954dcf,'call','0x196e6b0'),
            (0x1955ca8,'mov','eax, dword ptr [rbx + 0x28]'),(0x1955cb2,'jne','0x1955d75'),
            (0x1955db8,'movss','xmm6, dword ptr [rdi + 0x130]'),(0x1955e28,'mov','qword ptr [rsi + 0x20], rbx'),
            (0x1955e3e,'call','0x196e910'),(0x196e9ef,'mov','eax, dword ptr [rdi + 0x38]'),
            (0x196e9f2,'cmp','eax, 1'),(0x196e9f5,'je','0x196ea25'),(0x196ea39,'jmp','0x196eab0'),
            (0x196eb54,'movzx','eax, byte ptr [rbx + 0xa0]'),(0x196eb61,'je','0x196ebaa'),
            (0x196eba2,'mov','ebx, dword ptr [rbx + 0x80]'),(0x196ebe7,'mov','eax, dword ptr [rbx + 0x80]'),
            (0x196ebed,'lea','ebx, [rax + 1]'),(0x196ec52,'mov','rax, qword ptr [rdi + 0x88]'),
            (0x196ec62,'call','0x181f820'),(0x196ec71,'mov','rdi, qword ptr [rsi + 0x20]'),
            (0x196eca6,'cmp','rdi, rbx'),(0x196eca9,'setg','al'),(0x196ecae,'je','0x196ee8d'),
            (0x196ed3e,'cmp','edi, eax'),(0x196ed58,'jg','0x196ee8d'),(0x196eda5,'lea','edx, [rax + 1]'),
            (0x196edae,'call','0x1936750'),(0x193679f,'mov','dword ptr [rdi + 0x80], ebx'),
            (0x196ee00,'call','0x19367b0'),(0x196ee56,'call','0x196e630'),(0x196ee8a,'call','r10')]:operation(site,op,args)
        for method,entry in zip([m for m in methods if m['owner']==WORLD+'TriggerElement' and m['name']=='Trigger'],
                                [0x1956fc0,0x1957040],strict=True):
            count=len(method['params'])
            check(main[int(method['token'],16)-0x06000001-138]==entry and entry in starts and
                  count==(2 if entry==0x1956fc0 else 3),'Trigger overload')
            gameplay['TriggerElement.Trigger/'+str(count)]=hex(entry)
        # The two-argument call counts. Zero and finish explicitly bypass that step.
        # A positive cap marks the listener free before iterating its effects.
        for site,op,args in [
            (0x1952c17,'call','0x18af250'),(0x1952c6d,'xor','edx, edx'),(0x1952c6f,'call','0x18bd5b0'),
            (0x195655a,'mov','r14, qword ptr [rbx + 0x258]'),(0x19565a0,'mov','ebp, dword ptr [rdi + 0x78]'),
            (0x19565e9,'mov','esi, dword ptr [rdi + 0x84]'),(0x195662f,'mov','eax, dword ptr [rdi + 0x28]'),
            (0x1956637,'mov','r9d, eax'),(0x195663f,'mov','r8d, esi'),(0x1956642,'mov','edx, ebp'),(0x1956647,'call','0x196f250'),
            (0x196f2b0,'mov','dword ptr [rbx + 0x18], ebp'),(0x196f2b3,'mov','dword ptr [rbx + 0x1c], esi'),
            (0x196f2b6,'mov','dword ptr [rbx + 0x14], edi'),(0x196f2b9,'mov','dword ptr [rbx + 0x10], 0'),
            (0x196f4f1,'cmp','dword ptr [rbx + 0x14], 0'),(0x196f4f5,'je','0x196f50f'),(0x196f4f7,'cmp','dword ptr [rbx + 0x14], 1'),
            (0x196f4fb,'mov','eax, dword ptr [rbx + 0x1c]'),(0x196f4fe,'jne','0x196f512'),(0x196f502,'jne','0x196f512'),
            (0x196f504,'mov','eax, 1'),(0x196f50f,'mov','eax, dword ptr [rbx + 0x18]'),
            (0x1951981,'mov','rcx, qword ptr [rdi + 0x258]'),(0x1951993,'call','0x196f140'),(0x19519ea,'je','0x1951db5'),
            (0x196f183,'call','0x196f4b0'),(0x196f188,'cmp','eax, -1'),(0x196f18d,'mov','al, 1'),
            (0x196f19f,'cmp','eax, dword ptr [rbx + 0x10]'),(0x196f1a2,'setg','al'),
            (0x1954b0e,'xor','r9d, r9d'),(0x19559ba,'xor','r9d, r9d'),(0x19559c9,'call','0x1957040'),
            (0x195701f,'mov','r9b, 1'),(0x195702b,'call','0x1957040'),(0x1957062,'movzx','esi, r9b'),
            (0x19572a6,'test','sil, sil'),(0x19572a9,'je','0x19572eb'),(0x19572bd,'call','0x196f200'),
            (0x196f241,'inc','dword ptr [rbx + 0x10]'),(0x19572d4,'call','0x196f2e0'),(0x196f323,'call','0x196f4b0'),
            (0x196f32a,'jle','0x196f34e'),(0x196f333,'mov','ebx, dword ptr [rdi + 0x10]'),(0x196f345,'setge','al'),
            (0x19572db,'je','0x19572eb'),(0x19572e0,'mov','dl, 1'),(0x19572e5,'call','0x18bd5b0'),
            (0x18bd601,'mov','byte ptr [rdi + 0x110], bl'),(0x18bbb01,'movzx','eax, byte ptr [rbx + 0x110]')]:operation(site,op,args)
        # With an event timestamp: readiness precedes the condition list. Only a passed check and
        # a completed interval counter write the timestamp; a failed roll returns to the iterator.
        for site,op,args in [
            (0x1951b34,'cmp','qword ptr [rsi + 0x50], 0'),(0x1951b39,'ja','0x1951b95'),
            (0x1951ba7,'call','0x1936110'),(0x1936151,'mov','rax, qword ptr [rbx + 0x98]'),
            (0x1951baf,'je','0x1951d69'),(0x1951bbf,'mov','r14, qword ptr [rsi + 0x50]'),
            (0x1951bc3,'sub','r14, rax'),(0x1951bd8,'call','0x1936390'),(0x19363d1,'mov','rax, qword ptr [rbx + 0x68]'),
            (0x1951cf7,'cmp','r14, rax'),(0x1951cfa,'setae','al'),(0x1951d56,'jne','0x1951d69'),
            (0x193a8b7,'xorps','xmm6, xmm6'),(0x193a90c,'cmp','eax, 0x1388'),(0x193a911,'jl','0x193aa04'),
            (0x193a951,'call','0x3db08e0'),(0x193a9a6,'call','0x2042e00'),(0x193a9ab,'comiss','xmm0, xmm6'),(0x193a9ae,'seta','sil'),
            (0x193eb9f,'test','al, al'),(0x193ebb2,'jmp','0x193ec60'),(0x193ec08,'jmp','0x193e967'),(0x193ec2c,'jmp','0x193e967'),
            (0x193ecae,'lea','edx, [rax + 1]'),(0x193ece7,'cmp','r14d, eax'),(0x193ecea,'jl','0x193edd0'),
            (0x193edb2,'mov','rdx, qword ptr [rdi + 0x50]'),(0x193edb6,'call','0x1936880'),(0x19368d1,'mov','qword ptr [rdi + 0x98], rbx'),
            (0x193edcb,'jmp','0x193ee9c'),(0x193ee68,'jmp','0x193e967'),(0x193eedc,'call','0x193f570')]:operation(site,op,args)
        check(struct.unpack('<f',pe.get_data(0x1951c1f+0xbb99fe1,4))[0]==1000,'trigger interval milliseconds')
        # Event condition 11 uses collection membership; the same key in the normal dictionary has a different handler.
        check(tuple(main[48658:48660])==(0x1939210,0x19393d0),'event condition 11 pair')
        check(0x193bbbb+struct.unpack('<i',pe.get_data(0x193bbb7,4))[0]==0x19393e9+struct.unpack('<i',pe.get_data(0x19393e5,4))[0], 'event condition 11 constructor')
        locate('ChangePropertyElement','Parse',132,0x18f8a10)
        locate('ChangePropertyElement','BeforeExecute',132,0x18f34d0)
        locate('ChangePropertyElement','OnExecuteElement',132,0x18f64a0)
        locate('BaseElement','BeforeExecute',134,0x18adf60)
        # A property is rejected only for sample > threshold, unlike critical and formula 200001.
        check(struct.unpack('<f',pe.get_data(0x18f389e+0xbbf8666,4))[0]==10000,'property gate divisor')
        check(struct.unpack('<I',pe.get_data(0x18fdeec+5*4,4))[0]==0x18fdc83,'property skill tag condition')
        # Condition 3 tests membership in each live element's tags, not its damage class or name.
        check(struct.unpack('<I',pe.get_data(0x18fdeec+3*4,4))[0]==0x18fda85,'property target element tag condition')
        for site,op,args in [
            (0x18fd98d,'call','0x3d1e230'),(0x18fd994,'jne','0x18fd9b1'),(0x3d1e276,'mov','edx, 0x18'),
            (0x18fdab3,'call','0x3d1dda0'),(0x3d1dde6,'mov','edx, 0xc'),(0x18fdac9,'call','0x1831940'),
            (0x1831992,'call','0x18309b0'),(0x18309bf,'mov','esi, edx'),(0x1830add,'call','0x8659d50'),
            (0x1830b2c,'mov','rax, qword ptr [rdi + 0x170]'),(0x1830b3f,'mov','edx, esi'),(0x1830b44,'call','0x95019a0'),
            (0x1830b4b,'je','0x1830ad1'),(0x1830b5c,'mov','al, 1'),(0x1830b9a,'xor','al, al'),
            (0x18fdb05,'setg','r14b'),(0x1914260,'call','0x7621760'),(0x7621fbf,'mov','rcx, qword ptr [rdi + 0x170]'),
            (0x762207f,'call','0x181e980'),(0x7622093,'call','0x3cc2180'),(0x3cc21d4,'mov','edx, 0x48'),
            (0x76220a8,'call','0x7d0a380'),(0x76220c2,'call','0x54d0')]:operation(site,op,args)
        for site,op,args in [
            (0x18f3754,'call','0x18adf60'),(0x18f3798,'mov','eax, dword ptr [rsi + 0xe8]'),(0x18f37ad,'xor','edx, edx'),
            (0x18f37b6,'call','0x7d0a380'),(0x18f37d6,'call','0x23ad9b0'),(0x18f385c,'call','0x2042e00'),
            (0x18f3868,'movaps','xmm6, xmm0'),(0x18f3886,'xor','edx, edx'),(0x18f3888,'mov','r8d, 0x2710'),
            (0x18f3891,'call','0x45c6280'),(0x18f3896,'mulss','xmm6, dword ptr [rip + 0xbbf8666]'),
            (0x18f38a5,'comiss','xmm0, xmm6'),(0x18f38a8,'ja','0x18f3a5d'),(0x18f3a65,'call','0x18bd5b0'),
            (0x18f3a6a,'jmp','0x18f3a32'),(0x18f3a32,'xor','al, al'),(0x18f3a59,'mov','al, 1'),
            (0x45c6435,'jmp','0x652f0f0'),(0x45c6441,'call','0x2076e20'),(0x2076e7a,'jmp','0xcfecc10'),
            (0x652f15e,'sub','ebx, edi'),(0x652f167,'call','0x652f190'),(0x652f210,'shr','eax, 1'),
            (0x652f16d,'idiv','ebx'),(0x652f16f,'lea','eax, [rdi + rdx]'),(0x18f66e4,'mov','edx, dword ptr [r13 + 0x30]'),
            (0x18f66f3,'call','0x23ad9b0'),(0x18f673e,'call','0x2042e00'),(0x18f6753,'movss','dword ptr [rax], xmm6'),
            (0x18fc8ea,'call','0x18fd320'),(0x18fd3d8,'call','0x18fd890'),(0x18fd3df,'je','0x18fd3f0'),
            (0x18fd9c0,'call','0x3d1dce0'),(0x18fd9d7,'mov','ecx, dword ptr [rdx + rax*4 + 0x18fdeec]'),
            (0x18fdca8,'call','0x1778290'),(0x18fdcb1,'jle','0x18fdebd'),(0x18fdcdf,'call','0x183cda0'),
            (0x18fdcf2,'call','0x181feb0'),(0x18fdd02,'call','0x3f2a0d0'),(0x18fdd10,'call','0x3d1e050'),
            (0x3d1e096,'mov','edx, 0x14'),(0x18fdd2a,'call','0x95019a0')]:operation(site,op,args)
        for site,op,args in [(0x193bb98,'mov','rdi, qword ptr [rcx + 8]'),(0x193bc2e,'mov','edx, 0xb'),(0x193bc36,'call','0x81a2560'),
            (0x19392ea,'mov','ecx, 2'),(0x19392f2,'call','0x3d60'),(0x1939316,'call','0xa9dee40'),(0x1939352,'call','0x3db08e0'),
            (0x1939359,'je','0x193939f'),(0x1939382,'call','0x944e4d0'),(0x1939390,'call','0x3db08e0'),(0x1939395,'cmp','edi, eax'),
            (0x1939397,'je','0x193939f'),(0x193939f,'mov','al, 1'),(0x18f8c2e,'call','0x18f3c40'),(0x18f3dca,'cmp','eax, 2'),
            (0x18f3dcd,'je','0x18f42d5'),(0x18f431d,'call','0x81932f0'),(0x18f45cb,'call','0x18fd290'),(0x18f45d8,'call','0x3d7efd0')]:operation(site,op,args)
        locate('BuffElement','OnLayerChange',132,0x18ed570)
        # Synchronized count restoration is gated by a presence flag and replaces the count, independently of the weakness value.
        for site,op,args in [
            (0x1abfda8,'call','0x1ac3be0'),(0x1abfdaf,'jne','0x1abff95'),(0x1abfdf0,'cmp','rax, qword ptr [rdi + 0x68]'),
            (0x1abfdf4,'jbe','0x1abff95'),(0x1abfe58,'call','0x6bb1380'),(0x6bb13cd,'movzx','eax, byte ptr [rbx + 0x48]'),
            (0x1abfe5f,'je','0x1abfe78'),(0x1abfe66,'call','0x6bb1610'),(0x6bb165d,'mov','eax, dword ptr [rbx + 0x4c]'),
            (0x1abfe6e,'mov','edx, eax'),(0x180137f,'cmp','byte ptr [rbx + 0x5a], 0'),(0x1801383,'je','0x180139c'),
            (0x1801385,'mov','eax, 0x7fffffff'),(0x180138f,'cmovbe','eax, edi'),(0x1801394,'mov','dword ptr [rbx + 0x5c], eax'),
            (0x1801397,'call','0x17fcdb0'),(0x1abfea2,'call','0x6bb1320'),(0x1abfec5,'call','0x18042a0')]:operation(site,op,args)
        # The event number is compared before the condition dictionary. The layer notification alone cannot identify event 12.
        for site,op,args in [
            (0x1956f91,'mov','rcx, qword ptr [rbx + 0x248]'),(0x1956fad,'jmp','0x193e8a0'),
            (0x193ea7c,'mov','eax, dword ptr [r14 + 0x38]'),(0x193ea89,'cmp','eax, dword ptr [rdi + 0x10]'),
            (0x193ea8c,'jne','0x193ea9f'),(0x193ea9d,'jmp','0x193eb16'),(0x193eabe,'jmp','0x193e967'),
            (0x193eb85,'mov','rcx, qword ptr [rbx + 0x48]'),(0x193eb9d,'call','rax'),(0x193eba1,'je','0x193ebb7'),
            (0x1951a61,'mov','eax, dword ptr [rbx + 0x38]'),(0x1951a6d,'cmp','eax, dword ptr [rsi + 0x10]'),
            (0x1951a70,'setne','bl'),(0x1951abc,'jne','0x1951db5'),(0x1951db5,'xor','al, al'),
            (0x18ef2eb,'mov','dword ptr [rbx + 0xac], edi'),(0x18ef35a,'mov','ecx, 3'),(0x18ef35f,'call','0x45c2540'),
            (0x18ef439,'cmp','eax, dword ptr [rbx + 0x260]'),(0x18ef46e,'call','0x18eb740'),
            (0x18ed606,'cmp','eax, dword ptr [rbx + 0x260]'),(0x18ed60c,'je','0x18ed645'),(0x18ed640,'jmp','0x18eb740')]:operation(site,op,args)
        # DotDamageElement.Parse forcibly sets isLasting, even when the raw flag is false.
        # The damage list compares ConfigObject keys. Type 3 releases the old object, type 5
        # releases the incoming one. The general element list has the same two branches.
        locate('BaseElement','get_config',134,0x18bb330)
        locate('BaseElement','get_isLasting',134,0x18bbcf0)
        locate('BaseElement','get_isRemote',134,0x18bbe50)
        locate('BaseElement','get_p_executor',134,0x18bc3d0)
        for name,entry in [('get_p_attacker',0x18bc200),('get_p_source',0x18bc550),('get_free',0x18bbac0),('set_free',0x18bd5b0),
                           ('get_elementConfigId',0x18bb590),('get_elementId',0x18bb5e0),('get_combineNumber',0x18bb290),('get_combineType',0x18bb2e0)]:
            locate('BaseElement',name,134,entry)
        # A damage event carries one executor. Selector 1 directly uses it, whereas 19 resolves
        # another handle from the sender. Do not equate that query with an area of effect.
        for site,op,args in [
            (0x18bc241,'mov','rax, qword ptr [rbx + 0x10]'),(0x18bc591,'mov','rax, qword ptr [rbx + 0x28]'),
            (0x18bb5d1,'mov','eax, dword ptr [rbx + 0xd8]'),(0x18bb621,'mov','eax, dword ptr [rbx + 0x140]'),
            (0x18bb2d1,'mov','eax, dword ptr [rbx + 0x108]'),(0x18bb321,'mov','eax, dword ptr [rbx + 0xf8]'),
            (0x18a55bd,'mov','rax, qword ptr [rdx + 0xd38]'),(0x18a55d3,'mov','qword ptr [rsp + 0x48], rax'),
            (0x18a55db,'mov','r8, qword ptr [rdx + 0xd48]'),(0x18a55f2,'mov','qword ptr [rsp + 0x58], rax'),
            (0x18a55fa,'mov','r8, qword ptr [rdx + 0xd28]'),(0x18a560e,'mov','qword ptr [rsp + 0x50], rax'),
            (0x18a6333,'mov','rbx, qword ptr [rsp + 0x58]'),(0x18a6338,'mov','r14, qword ptr [rsp + 0x48]'),
            (0x18a633d,'mov','r13, qword ptr [rsp + 0x50]'),(0x18a6361,'mov','r9, rbx'),(0x18a6364,'mov','r8, r14'),(0x18a6367,'mov','rdx, r13'),
            (0x202d946,'mov','r15, r9'),(0x202d949,'mov','r14, r8'),(0x202d94c,'mov','r12, rdx'),
            (0x202db2f,'mov','r8, r15'),(0x202db37,'mov','rdx, r14'),(0x202db3a,'mov','rcx, r14'),
            (0x202db92,'mov','r8, r15'),(0x202db9a,'mov','rdx, r12'),(0x202db9d,'mov','rcx, r12'),
            (0x202dbad,'cmp','byte ptr [rax + 0xc], 0'),(0x202dbd1,'mov','r9d, 0x37'),(0x202dbe5,'call','0x207e1c0'),
            (0x18a0dc6,'mov','rax, qword ptr [rdx + 0xd38]'),(0x18a0df9,'mov','r8, qword ptr [rdx + 0xd48]'),(0x18a0e2d,'mov','r8, r15'),
            (0x18a3eff,'mov','rax, qword ptr [r8 + 0xd48]'),(0x18a3f6c,'mov','rax, qword ptr [r8 + 0xd38]'),
            (0x1c120e4,'mov','ebx, dword ptr [rbx + 0x3d4]'),(0x1c12101,'jmp','0x1cda860'),(0x1cda8f2,'mov','rcx, qword ptr [rcx + 0x80]'),
            (0x1cda8fb,'call','0x7faa160'),(0x16e6fc1,'mov','rax, qword ptr [rbx + 0x10]'),(0x197bbf6,'jmp','0x197b861')]:operation(site,op,args)
        locate('DamageElementBase','get_iConfig',132,0x190aba0)
        locate('DamageElementBase','Lens.Framework.Utility.IDamageElementBase.get_config',132,0x1909180)
        locate('BaseElement','set_isLasting',134,0x18bd8b0)
        for site,op,args in [
            (0x18bb371,'mov','rax, qword ptr [rbx + 0xd0]'),(0x18bbd31,'movzx','eax, byte ptr [rbx + 0x120]'),
            (0x18bd901,'mov','byte ptr [rdi + 0x120], bl'),(0x1914319,'mov','byte ptr [rbx + 0x120], 1'),
            (0x18a5d3e,'call','0x1899b70'),(0x1899bb1,'movzx','eax, byte ptr [rbx + 0x120]'),(0x18a5d45,'je','0x18a62e7'),
            (0x18bb321,'mov','eax, dword ptr [rbx + 0xf8]'),(0x18998f1,'mov','eax, dword ptr [rbx + 0xf8]'),
            (0x18a5d63,'call','0x18998b0'),(0x18a5d68,'cmp','eax, 3'),(0x18a5d6b,'je','0x18a6073'),
            (0x18a6109,'mov','rax, qword ptr [rsi + 0xd0]'),(0x18a611c,'call','0x18a3780'),(0x18a6123,'je','0x18a6144'),
            (0x18a6141,'mov','r12, rax'),(0x18a616c,'mov','rdx, r12'),(0x18a616f,'call','0x958a1c0'),
            (0x18a6189,'mov','rcx, r12'),(0x18a618c,'jmp','0x18a62d0'),(0x18a62d2,'call','0x67d9c60'),
            (0x18a62fb,'mov','rdx, rsi'),(0x18a62fe,'call','0x5530'),(0x18a5d7b,'cmp','eax, 4'),(0x18a5d7e,'je','0x18a5e61'),
            (0x18a5f69,'mov','ecx, 0x5c'),(0x18a5f6e,'mov','r9, rsi'),(0x18a5f71,'mov','r8, rbx'),(0x18a5f7b,'call','0x6dd0'),
            (0x18a5d89,'call','0x18998b0'),(0x18a5d8e,'cmp','eax, 5'),(0x18a5d91,'jne','0x18a62e7'),
            (0x18a5dde,'mov','ecx, 0x23'),(0x18a5ded,'call','0x3d60'),(0x18a5e29,'mov','rax, qword ptr [rsi + 0xd0]'),
            (0x18a5e3c,'call','0x18a3780'),(0x18a37f9,'jmp','0x3d22f30'),(0x3d22f8b,'cmp','edi, ebx'),(0x3d22fb1,'jmp','0x3d24cb0'),
            (0x3d24d8f,'call','0x65beae0'),(0x65beae0,'cmp','ecx, edx'),(0x65beae2,'sete','al'),
            (0x18a5e43,'jne','0x18a604f'),(0x18a6066,'mov','rcx, rsi'),(0x18a6069,'call','0x67d9c60'),(0x18a606e,'jmp','0x18a5305'),
            (0x18a6fdd,'cmp','eax, 3'),(0x18a6fe0,'je','0x18a7452'),(0x18a754f,'cmp','eax, 3'),(0x18a7552,'je','0x18a75b1'),
            (0x18a75c8,'call','0x958a1c0'),(0x18a75e2,'mov','rcx, r14'),(0x18a75e5,'jmp','0x18a7702'),(0x18a7704,'call','0x67d9c60'),
            (0x18a6ffa,'cmp','eax, 5'),(0x18a6ffd,'je','0x18a737f'),(0x18a73f5,'call','0x18a3780'),(0x18a73fc,'jne','0x18a7412'),
            (0x18a7429,'mov','rcx, rsi'),(0x18a742c,'call','0x67d9c60'),
            # Already free or duration >= totalTime: both enqueue in +50, then event 11 before cleanup/event 12.
            (0x18a4470,'mov','ecx, 0x40'),(0x18a4486,'jne','0x18a4551'),(0x18a44a8,'mov','ecx, 0x3a'),
            (0x18a44bf,'mov','ecx, 0x3b'),(0x18a44d3,'comiss','xmm6, xmm0'),(0x18a44d6,'jb','0x18a43d3'),
            (0x18a44dc,'mov','ecx, 0x41'),(0x18a44e1,'mov','r9b, 1'),(0x18a44f3,'mov','rcx, qword ptr [r13 + 0x50]'),
            (0x18a450a,'call','0x5530'),(0x18a4526,'call','0x9408a10'),(0x18a4551,'mov','rcx, qword ptr [r13 + 0x50]'),
            (0x18a4568,'call','0x5530'),(0x18a4584,'call','0x9408a10'),(0x18a464e,'mov','r9d, 0xb'),(0x18a465c,'call','0x207ea70'),
            (0x18a4043,'call','0x67d9c60'),(0x18a404c,'jns','0x18a3eb0'),(0x18a4062,'mov','dword ptr [rcx + 0x18], ebx')]:operation(site,op,args)
        # Event check 0 and normal check 1 use the same list but different handler dictionaries.
        for site,op,args in [
            (0x1951da9,'xor','edx, edx'),(0x1951dae,'call','0x1951e70'),(0x1951e7a,'mov','dword ptr [rsp + 0x10], edx'),
            (0x1951fb3,'je','0x1952053'),(0x1951fbc,'je','0x1952053'),(0x1952355,'mov','ecx, dword ptr [rsp + 0x118]'),
            (0x195235c,'call','0x193a6e0'),(0x193a6ee,'mov','dword ptr [rax + 8], ecx'),
            (0x193aa2d,'cmp','dword ptr [rsp + 0x120], 0'),(0x193aa35,'jne','0x193aa73'),
            (0x193aa65,'call','0x193ae60'),(0x193aaaf,'call','0x193ad30'),(0x193adf1,'mov','rcx, qword ptr [rdx]'),
            (0x193af0e,'call','0x3db0880'),(0x193af21,'mov','rcx, qword ptr [rdx + 8]'),(0x193af38,'call','0x819d230'),
            (0x193c120,'mov','rdi, qword ptr [rcx + 8]'),(0x193c1b6,'mov','edx, 0xd'),(0x193c1be,'call','0x81a2560'),
            (0x193791a,'call','0x3d60'),(0x1937928,'call','0x3db08e0'),(0x193792d,'cmp','ebx, eax'),(0x193792f,'sete','al'),
            (0x3db08c6,'mov','edx, 4'),(0x3db0926,'mov','edx, 8')]:operation(site,op,args)
        check(tuple(main[48674:48676])==(0x1937880,0x1937960),'event condition 13 pair')
        # +5c selects the operation over the list. 0 exits false on the first miss;
        # 1 exits true on the first hit. Exhaustion returns true for 0 and 2.
        for site,op,args in [
            (0x19520e2,'mov','eax, dword ptr [rsi + 0x5c]'),(0x19520e5,'mov','dword ptr [rsp + 0x68], eax'),
            (0x1952351,'mov','edx, dword ptr [rsp + 0x68]'),(0x193a706,'mov','r15d, edx'),
            (0x193ab32,'je','0x193abe1'),(0x193ab38,'sub','ecx, 1'),(0x193ab3b,'je','0x193abb7'),
            (0x193abb7,'test','sil, sil'),(0x193abba,'je','0x193abe6'),(0x193abbc,'mov','bl, 1'),
            (0x193abe1,'test','sil, sil'),(0x193abe4,'je','0x193abeb'),(0x193abeb,'xor','bl, bl'),
            (0x193ac57,'test','r15d, r15d'),(0x193ac5c,'mov','ebx, 1'),(0x193ac63,'cmp','r15d, 2'),(0x193ac67,'sete','bl'),
            # Shared element-event constructor; the player track broadcasts use a different channel.
            (0x790c942,'mov','r14d, r9d'),(0x790c945,'mov','rdi, r8'),(0x790c948,'mov','rsi, rdx'),(0x790c94b,'mov','rbp, rcx'),
            (0x790c9ea,'mov','qword ptr [rax + 0x18], rbp'),(0x790c9fa,'mov','qword ptr [rbx + 0x28], rsi'),
            (0x790ca0a,'mov','qword ptr [rbx + 0x20], rdi'),(0x790ca33,'mov','dword ptr [rbx + 0x10], r14d'),
            (0x193ea89,'cmp','eax, dword ptr [rdi + 0x10]'),(0x207df48,'mov','rcx, qword ptr [rbx + 0x28]'),
            (0x207df93,'mov','rcx, qword ptr [rax + 0x138]'),(0x207dfaa,'jmp','0x17fa820'),
            (0x197b8ec,'mov','rbx, qword ptr [rbx + 0x20]'),(0x197bbb6,'mov','rcx, qword ptr [rbx + 0x28]'),
            (0x197bbc5,'call','0x16e6f80'),(0x197bbe3,'mov','rax, qword ptr [rdx + 0x1c8]'),(0x197bbf1,'call','rax'),
            (0x207eef5,'mov','ebx, r9d'),(0x207efe5,'mov','r9d, ebx'),(0x207eff1,'call','0x790c920'),
            (0x207f068,'mov','dword ptr [rbx + 0x60], eax'),(0x207f0bf,'mov','dword ptr [rbx + 0x64], eax'),(0x207f0e4,'call','0x207def0'),
            (0x19d608e,'mov','r15d, dword ptr [rdi + 0x58]'),(0x19d6092,'mov','r12d, dword ptr [rdi + 0x5c]'),
            (0x19d60bc,'call','0x19c9b90'),(0x19c9ce4,'call','0x7faa160'),(0x19c9ceb,'je','0x19c9ee0'),
            (0x19c9e2b,'call','0x1aa1840'),(0x19c9e42,'call','0x1aa2630'),(0x19d635d,'mov','r9d, 6'),(0x19d637b,'call','0x207eee0'),
            (0x18a3e8c,'mov','r14, qword ptr [rbp + 0x50]'),(0x18a3f97,'mov','ecx, 0x3c'),(0x18a3fa6,'je','0x18a400b'),
            (0x18a3faf,'mov','ecx, 0x44'),(0x18a3fbe,'jne','0x18a400b'),(0x18a3fc7,'mov','ecx, 0x76'),(0x18a3fcf,'call','0x3d60'),
            (0x18a3fdb,'mov','edi, eax'),(0x18a3fef,'mov','r9d, 0xc'),(0x18a4000,'mov','dword ptr [rsp + 0x20], edi'),(0x18a4006,'call','0x207ea70'),
            (0x207ea85,'mov','ebx, r9d'),(0x207eb6a,'mov','r9d, ebx'),(0x207eb76,'call','0x790c920'),
            (0x207ebed,'mov','dword ptr [rbx + 0x60], eax'),(0x207ec12,'call','0x207def0'),
            (0x207e1e1,'mov','r14d, r9d'),(0x207e34c,'mov','r9d, r14d'),(0x207e358,'call','0x790c920'),(0x207e6cd,'call','0x207def0'),
            (0x18a599e,'call','0x202d930'),(0x18a6314,'call','0x18a07a0'),(0x18a636d,'call','0x202d930'),
            (0x202da47,'mov','rsi, qword ptr [rbp + 0x320]'),(0x202da6b,'cmp','eax, 5'),(0x202da6e,'je','0x202dc91'),
            (0x202da88,'cmp','eax, 0xb'),(0x202da8b,'je','0x202dc91'),(0x202da98,'mov','ecx, 4'),(0x202daa0,'call','0x3d60'),
            (0x202daa7,'jne','0x202dc91'),(0x202db29,'mov','r9d, 2'),(0x202db3d,'call','0x207e1c0'),
            (0x202db8c,'mov','r9d, 2'),(0x202dba0,'call','0x207e1c0'),
            (0x18a0bb7,'mov','ebx, dword ptr [rcx + 0x80]'),(0x18a0c00,'call','0x68d1210'),(0x18a0c6d,'mov','ebx, dword ptr [rax + 0x88]'),
            (0x18a0cb9,'call','0x68c8e60'),(0x18a0cf5,'mov','eax, dword ptr [rdi + 0x2d4]'),(0x18a0cfb,'subss','xmm6, xmm7'),
            (0x18a0d0e,'comiss','xmm6, xmm0'),(0x18a0d11,'jbe','0x18a0e40'),(0x18a0db5,'mov','eax, dword ptr [rcx + 0x5c]'),
            (0x18a0db8,'cmp','ebx, eax'),(0x18a0dba,'je','0x18a0e40'),(0x18a0e27,'mov','r9d, 0x19'),(0x18a0e3b,'call','0x207e1c0')]:operation(site,op,args)
        for setup,event,site in [(0x19cf404,0x19cf440,0x19cf44f),(0x19d21d6,0x19d2206,0x19d2223),(0x19d3ff6,0x19d403f,0x19d404e)]:
            operation(setup,'call','0x19d0900')
            operation(event,'mov','r9d, 5')
            operation(site,'call','0x207eee0')
        check(0x193c143+struct.unpack('<i',pe.get_data(0x193c13f,4))[0]==0x1937979+struct.unpack('<i',pe.get_data(0x1937975,4))[0], 'event condition 13 constructor')
        for name,entry,selector in [('CanNormalTrigger',0x1951840,1),('CanZeroTrigger',0x1951e10,2),
                                    ('CanFinishTrigger',0x19517e0,3)]:
            locate('TriggerElement',name,138,entry)
            operation(entry+0x41,'mov','r8, qword ptr [rbx + 0x238]')
            operation(entry+0x4b,'mov',f'edx, {selector}')
            operation(entry+0x55,'jmp','0x1951e70')
        operation(0x1951fc5,'je','0x1952018')
        operation(0x1951fca,'je','0x1951fe0')
        # TriggerElement's default event copies the attacker handle into +18. Target selector 2 reads that slot.
        operation(0x1951300,'mov','rax, qword ptr [rsi + 0x10]')
        operation(0x1951311,'mov','qword ptr [rbx + 0x18], rax')
        operation(0x1954ae6,'mov','edx, 2')
        for site,callee in [(0x1954aeb,0x1951e70),(0x1954b1b,0x1957040),(0x1957494,0x3db1750),
                            (0x19574f0,0x197acd0),(0x197ae6f,0x197b7a0)]:
            operation(site,'call',hex(callee))
        selectors=struct.unpack('<28I',pe.get_data(0x197bd50,112))
        check([selectors[i] for i in (0,1,2,3,8,15,16,19)]==[0x197b850,0x197b8df,0x197b8f5,0x197b90b,0x197b9cf,0x197bb1f,0x197bb38,0x197bba9],'trigger target table')
        # A stop has the same initiator and sender and no third entity. Before resolving effects,
        # the trigger fills a missing third entity with its executor; this matters for selector 8.
        for site,op,args in [
            (0x19d6347,'mov','rsi, qword ptr [rdi + 0x70]'),(0x19d6368,'xor','r8d, r8d'),(0x19d6370,'mov','rdx, rsi'),(0x19d6373,'mov','rcx, rsi'),
            (0x207eef8,'mov','rdi, r8'),(0x207eefb,'mov','rsi, rdx'),(0x207efe8,'mov','r8, rdi'),(0x207efeb,'mov','rdx, rsi'),
            (0x18bc411,'mov','rax, qword ptr [rbx + 0x18]'),(0x1957334,'cmp','qword ptr [rcx + 0x20], 0'),(0x1957339,'jne','0x195738b'),
            (0x195736f,'mov','rax, qword ptr [rdi + 0x18]'),(0x195737b,'mov','qword ptr [rcx + 0x20], rax'),
            (0x19574e5,'mov','rdx, qword ptr [rsp + 0x1c0]'),(0x197acec,'mov','rsi, rdx'),(0x197ae61,'mov','rdx, rsi'),
            (0x197b7c9,'mov','rbx, rdx'),(0x197b843,'mov','ecx, dword ptr [rdx + r14*4 + 0x197bd50]'),
            (0x197b85d,'mov','rbx, qword ptr [rbx + 0x28]'),(0x197b8c0,'call','0x5530'),(0x197b926,'call','0x1cf7780'),
            (0x1cf783a,'mov','rcx, qword ptr [rax + 0x208]'),(0x1cf784c,'jmp','0x1c12090'),
            (0x197b9dc,'mov','rdx, qword ptr [rbx + 0x20]'),(0x197b9e6,'call','0x197a760'),(0x197a84e,'cmp','eax, 0xb'),
            (0x197a851,'jne','0x197a8db'),(0x197a8c9,'mov','rax, qword ptr [rdx + 0x448]'),
            (0x197bb2e,'call','0x19775c0'),(0x19776b2,'call','0x1cd9670'),(0x1cd96ca,'mov','rax, qword ptr [rax + 0x158]'),
            (0x197775d,'mov','rcx, qword ptr [rdi + 0x208]'),(0x197776b,'call','0x17cfe70'),(0x1977786,'call','0x5530'),
            (0x197bb47,'call','0x1977800'),(0x19778fe,'call','0x1cd9e50'),(0x1cd9eb6,'mov','rcx, qword ptr [rcx + 0x1d0]'),
            (0x1cd9eda,'mov','rax, qword ptr [rcx + 0x10]'),(0x19779ad,'mov','rcx, qword ptr [rdi + 0x130]'),
            (0x19779bf,'call','0x17cfe70'),(0x19779df,'call','0x5530'),(0x197bbd3,'mov','rcx, qword ptr [rax + 0x18]'),
            (0x18fda1b,'call','0x3d1de00'),(0x3d1de46,'mov','edx, 0x10'),(0x18fda31,'call','0x1830bd0'),
            (0x1830c61,'mov','eax, dword ptr [rbx + 0x18]'),(0x1830c64,'test','edi, eax'),(0x1830c6b,'seta','al'),
            (0x190abe1,'mov','rax, qword ptr [rbx + 0x320]'),(0x19091c1,'mov','rax, qword ptr [rbx + 0x320]'),
            (0x18bbe91,'movzx','eax, byte ptr [rbx + 0x112]'),(0x18a07b9,'mov','rdi, r8'),(0x18a08e5,'movzx','eax, byte ptr [rdi + 0x112]'),
            (0x18a08f1,'jne','0x18a0ec8'),(0x18a632e,'call','0x17cfe70'),(0x18a6344,'je','0x18a6388')]:operation(site,op,args)
        check(struct.unpack('<I',pe.get_data(0x18fdeec+4,4))[0]==0x18fd9ef,'element mask condition')
        # Mode 1 counts matching entries, keeping the first index. Remove only that instance at
        # capacity before normal insertion. In particular it never calls the mode 4 Combine path.
        for site,op,args in [
            (0x18a6f73,'mov','ecx, 0x3c'),(0x18a6f89,'je','0x18a7709'),(0x18a6f8f,'mov','ecx, 0x30'),
            (0x18a6fad,'cmp','eax, 1'),(0x18a6fb0,'je','0x18a75ea'),(0x18a75ea,'mov','ecx, 0x34'),
            (0x18a75f6,'jle','0x18a7709'),(0x18a75fc,'mov','r12d, 0xffffffff'),(0x18a763f,'mov','ecx, 0x3e'),
            (0x18a7655,'mov','ecx, 0x3e'),(0x18a7669,'cmp','ebx, eax'),(0x18a766b,'jne','0x18a767d'),
            (0x18a766d,'inc','r14d'),(0x18a7676,'cmovns','eax, r12d'),(0x18a767a,'mov','r12d, eax'),
            (0x18a7696,'mov','ecx, 0x34'),(0x18a76aa,'cmp','r14d, eax'),(0x18a76ad,'jl','0x18a7709'),
            (0x18a76c3,'mov','edx, r12d'),(0x18a76c6,'call','0x92b8d80'),(0x18a76e2,'mov','edx, r12d'),
            (0x18a76e5,'call','0x9408a10'),(0x18a7704,'call','0x67d9c60'),(0x18a7712,'call','0x189fb90'),
            (0x18a6985,'mov','ecx, 0x44'),(0x18a699b,'jne','0x18a7746'),(0x18a7763,'call','0x189fb90'),
            (0x18a7768,'jmp','0x18a6645'),(0x17cfeb1,'cmp','dword ptr [rbx + 0x3a0], 0'),(0x17cfeb8,'sete','al'),
            (0x1c120e4,'mov','ebx, dword ptr [rbx + 0x3d4]'),(0x1c12101,'jmp','0x1cda860'),
            (0x1cda8f2,'mov','rcx, qword ptr [rcx + 0x80]'),(0x1cda8fb,'call','0x7faa160')]:operation(site,op,args)
        operation(0x197b902,'mov','rbx, qword ptr [rbx + 0x18]')
        # Table lookup uses 1000 + positive target minus attacker level, independently for stagger.
        operation(0x68ca73e,'sub','ebx, eax')
        operation(0x68ca76c,'lea','r9d, [rbx + 0x3e8]')
        operation(0x68d60ec,'lea','r9d, [rbx + 0x3e8]')
        operation(0x68ca7a4,'add','eax, 0x64')
        operation(0x68ca7b0,'lea','ecx, [rax + rax*4]')
        accessors=[x['name'] for x in methods if x['owner']=='Lens.Framework.Utility.IDamageElementParams']
        check(accessors[2]=='get_armerPenetration' and accessors[6:8]==['get_elementCalFactor','get_weakBreakDamageRate'],'element interface')
        operation(0x68c9590,'mov','ecx, 2')
        operation(0x68c95be,'divss','xmm9, xmm11')
        operation(0x68c9657,'comiss','xmm7, xmm9')
        operation(0x68c965b,'jbe','0x68c96f7')
        operation(0x68c96d6,'mov','eax, dword ptr [rcx + 0x78]')
        operation(0x68c96f3,'movaps','xmm9, xmm0')
        operation(0x68ca0d5,'subss','xmm15, xmm6')
        operation(0x68ca0da,'subss','xmm0, xmm9')
        operation(0x68ca0e3,'mulss','xmm15, xmm0')
        # SkillDmgUp returns the category multiplier from attributes 125..134, but both 1.0.0.30
        # damage exits discard it before reading. The default path overwrites the stack slot with
        # final damage at 0x68cb37e; the real path's next call at 0x68cdf88 clobbers xmm0.
        operation(0x68c9f3f,'call','0x68d4c50')
        operation(0x68c9f4b,'movss','dword ptr [rsp + 0x7c], xmm0')
        operation(0x68d5868,'movss','dword ptr [r14], xmm0')
        check(not any('rsp + 0x7c' in i.op_str for i in instructions(0x68c9f51,0x68cb379-0x68c9f51)),
              'category return read before overwrite')
        operation(0x68cb37e,'movss','dword ptr [rsp + 0x7c], xmm6')
        operation(0x68cdf6b,'call','0x68d4c50')
        operation(0x68cdf88,'call','0x3d60')
        check(not any('xmm0' in i.op_str for i in instructions(0x68cdf70,0x18)),'real category return read')
        operation(0x68cafdc,'call','0xedb0')
        operation(0x68cafec,'mov','dword ptr [rsp + 0x74], eax')
        operation(0x68cb682,'movd','xmm7, dword ptr [rsp + 0x74]')
        operation(0x68cb74d,'movaps','xmm3, xmm7')
        operation(0x68cb77c,'call','0x68c7d40')
        operation(0x68cc04d,'mov','dword ptr [rsp + 0x7c], eax')
        operation(0x68cc126,'movss','xmm15, dword ptr [rsp + 0x7c]')
        operation(0x68cc515,'mulss','xmm10, xmm15')
        operation(0x68cc520,'movss','dword ptr [r13 + 8], xmm10')
        operation(0x190bb84,'mov','r15, qword ptr [rax + 8]')
        operation(0x190be42,'mov','dword ptr [rsp + 0x68], r15d')
        operation(0x68cfd0c,'cvttss2si','eax, xmm0')  # hitting a shield, not creating one
        for addr,offset,attr in [(0x1e05fc6,0xc0,215),(0x1e06038,0xc4,216),(0x1e060aa,0xc8,205),(0x1e0611c,0xcc,202)]:
            operation(addr,'mov',f'dword ptr [rax + {hex(offset)}], {hex(attr)}')
        operation(0x68d5e1c,'mov','ebx, dword ptr [rax + 0x110]')
        operation(0x68d5f5a,'divss','xmm6, dword ptr [rip + 0x6c15fa2]')
        for addr,rhs in [(0x68d6148,'dword ptr [rcx]'),(0x68d6182,'xmm14'),(0x68d6187,'dword ptr [rcx]'),
                         (0x68d6193,'dword ptr [rcx]'),(0x68d6197,'dword ptr [rax]')]:
            operation(addr,'mulss','xmm6, '+rhs)
        operation(0x68d62f5,'call','0x17168a0')
        # Registration of formula 223 does not establish which targets can be broken in one hit.
        idx=next(i for i,r in enumerate(rows) if r['name']=='WeaknessPointChange')
        check(slots[start+idx]==0x68d58b0 and rows[idx]['params'][0]=='Lens.Framework.Utility.IDamageElementBase','weakness damage source')
        interface=[m['name'] for m in methods if m['owner']=='Lens.Framework.Utility.IDamageElementBase']
        check(interface==['get_collisionIsValid','get_GetCollisionType','get_useOneBreak','get_interruptionLevel','get_config'],'damage base slots')
        # GetOutputDamage: the extra normal-hit factor uses the current collision, not skill tags.
        locate('DamageElementBase','get_collisionIsValid',132,0x190a970)
        locate('DamageElementBase','get_GetCollisionType',132,0x190a890)
        locate('DamageElementBase','SetCurrentCollisionInfo',132,0x190a730)
        locate('CollisionInfo','IsValid',182,0x1e54380)
        check(mapping['get_BattleConfigManager']==0x68d6d30 and slots[start+3]==0x68d99b0,'battle config accessors')
        check(list(main[58375:58378])==[0x1e07a60,0x1e07ad0,0x1e07b50],'battle config adapter')
        for sites in [(0x68c9551,0x68c961f,0x68c9640,0x68d5b90,0x68cdc92,0x68cdcab),(0x68ca493,0x68ca589,0x68ca462,0x68cdf79,0x68ce012),
                      (0x68ca5a6,0x68ce032,0x68cad31,0x68ccc09,0x68ce1b1),(0x68d6589,0x68ccbd7,0x68ce17e),
                      (0x1e0507d,0x1e078f3),(0x68d6557,0x68c7b63,0x68cacf1,0x68ccbb9,0x68ce160,0x68c465c),
                      (0x68d6d5c,0x68ca4ec),(0x68d99e1,0x1e051c6),(0x1e0517e,0x1e07b75),
                      (0x68d6d74,0x68ca519,0x1e051de)]:
            check(len({site+7+instructions(site,7)[0].disp for site in sites})==1,'collision interface '+hex(sites[0]))
        for site,op,args in [
            (0x190a818,'movq','xmm0, qword ptr [rbx + 0x28]'),(0x190a822,'movd','dword ptr [rdi + 0x308], xmm0'),
            (0x190a8d1,'mov','eax, dword ptr [rbx + 0x308]'),(0x190c457,'mov','dword ptr [rbx + 0x308], 1'),
            (0x190aa39,'call','0x1e54380'),(0x1e543d1,'je','0x1e54412'),(0x1e543d8,'call','0x1e0ff90'),
            (0x1e543e8,'mov','rbx, qword ptr [rbx + 0x20]'),(0x1e54402,'call','0xcfe9b30'),(0x1e54409,'sete','al'),
            (0x68c92d4,'mov','rsi, rdx'),(0x68c9497,'xor','r15d, r15d'),(0x68c9626,'xor','ecx, ecx'),
            (0x68c962e,'mov','dword ptr [rbp - 0x80], r15d'),(0x68c9637,'call','0x3d60'),(0x68c963e,'je','0x68c9657'),
            (0x68c9647,'mov','ecx, 1'),(0x68c964f,'call','0x3d60'),(0x68c9654,'mov','dword ptr [rbp - 0x80], eax'),
            (0x68ca49a,'mov','ecx, 0xf'),(0x68ca4a9,'jle','0x68ca5c6'),(0x68ca590,'mov','ecx, 0xf'),
            (0x68d6d9a,'mov','rax, qword ptr [rax + 8]'),(0x68d9a26,'mov','qword ptr [rax + 8], rbx'),
            (0x1e05207,'mov','qword ptr [rax + 8], rbx'),(0x68ca527,'mov','rbx, qword ptr [rcx + 8]'),
            (0x68ca59d,'mov','r9d, dword ptr [rbp - 0x80]'),(0x68ca5a1,'mov','ecx, 1'),
            (0x68ca5b0,'mov','dword ptr [rsp + 0x20], eax'),(0x68ca5b4,'call','0x56c720'),
            (0x68ca5b9,'movss','dword ptr [rbp - 0x74], xmm0'),(0x68ca946,'mulss','xmm6, dword ptr [rbp - 0x74]'),
            (0x1e07b32,'mov','edx, ebx'),(0x1e07b34,'mov','ecx, edi'),(0x1e07b45,'jmp','0x1dda930'),
            (0x1dda9c2,'call','0x20f00a0'),(0x1dda9d9,'call','0x20f08e0'),(0x1dda9e0,'jne','0x1ddaa16'),
            (0x1dda9e2,'mov','rcx, qword ptr [rbx + 0x18]'),(0x1dda9f5,'call','0x20f08e0'),(0x1dda9fc,'jne','0x1ddaa16'),
            (0x20f013c,'cmp','dword ptr [rax + 0x10], esi'),(0x20f0141,'sub','ebx, 1'),(0x20f0144,'jns','0x20f0120'),
            (0x20f099c,'cmp','eax, esi'),(0x20f09a4,'inc','ebx'),(0x20f09c6,'movss','dword ptr [r14], xmm0'),
            (0x1ddaa16,'movss','xmm0, dword ptr [rsp + 0x40]')]:operation(site,op,args)
        default=instructions(0x1dda9fe,8)[0]
        check(default.mnemonic=='movss' and struct.unpack('<f',pe.get_data(default.address+default.size+default.disp,4))[0]==1,'collision miss multiplier')
        # Both damage paths look up the collision pair. All three paths separately test the current formula ID.
        formula_methods={'AddBlockFormulaId':0x68c5470,'ClearBlockFormulaId':0x68c8220,'_CheckBlockFormulaId':0x68d6500,'Calculate':0x68c7aa0}
        for name,addr in formula_methods.items():
            check(slots[start+next(i for i,m in enumerate(rows) if m['name']==name)]==addr,name)
        # InnerCalculate pushes the integer result unchanged. The provider also receives 0 and 10000;
        # its distribution cannot be observed here. The Unity fallback excludes the upper bound.
        for name,addr in [('InnerCalculate',0x68d1470),('CalcByOperator',0x68c6b80)]:
            check(slots[start+next(i for i,m in enumerate(rows) if m['name']==name)]==addr,name)
        check(struct.unpack('<I',pe.get_data(0x68d2794+5*4,4))[0]==0x68d2225,'formula random case')
        check(struct.unpack('<I',pe.get_data(0x68c6f58,4))[0]==0x68c6c32,'strict greater case')
        for addr,op,args in [(0x68d1ebc,'mov','ecx, dword ptr [rdi + rax*4 + 0x68d2794]'),(0x68d2228,'je','0x68d22b1'),
            (0x68d224d,'je','0x68d22b1'),(0x68d2293,'xor','ecx, ecx'),(0x68d2295,'mov','dword ptr [rsp + 0x28], 0x2710'),
            (0x68d22a3,'mov','dword ptr [rsp + 0x20], ecx'),(0x68d22a7,'call','0x56c900'),(0x68d22ac,'jmp','0x68d251d'),
            (0x68d22da,'mov','edx, 0x2710'),(0x68d22df,'xor','ecx, ecx'),(0x68d22e8,'call','0xcfecc10'),(0x68d22ed,'jmp','0x68d251d'),
            (0x68d2526,'movd','xmm1, eax'),(0x68d252d,'cvtdq2ps','xmm1, xmm1'),(0x68d2537,'call','0xa247710'),
            (0x68d1c7b,'call','0x68c6b80'),(0x68c6b96,'movaps','xmm6, xmm0'),(0x68c6b9e,'movaps','xmm7, xmm1'),
            (0x68c6c34,'comiss','xmm6, xmm7'),(0x68c6c37,'seta','al')]:operation(addr,op,args)
        check(list(main[58373:58375])==[0x1e04fd0,0x1e07980],'battle config setup and cleanup')
        # The two manager slots depend on separate loaded objects. No local default for the global float is inferred.
        check([main[i] for i in (58048,58062,58068,58080,58088)]==[0x1ddcca0,0x1ddad10,0x1dda930,0x1ddb880,0x1ddc790],'config callbacks')
        for sites in [(0x1dda98e,0x1ddcce4,0x1ddb854),(0x1ddaf61,0x1ddb8cc),(0x1ddb214,0x1ddc7dc)]:
            check(len({site+7+instructions(site,7)[0].disp for site in sites})==1,'config reference '+hex(sites[0]))
        for load,write,reset,offset in [(0x1ddaf8a,0x1ddb962,0x1dda394,0x30),(0x1ddb23d,0x1ddc872,0x1dda3e4,0x58)]:
            operation(load,'call','0x76f6f00')
            operation(write,'mov',f'qword ptr [rdi + {hex(offset)}], rax')
            operation(reset,'mov',f'qword ptr [rdi + {hex(offset)}], rsi')
        operation(0x1dda9b1,'mov','rbx, qword ptr [rbx + 0x58]')
        for site,op,args in [
            (0x68cda0e,'mov','rdi, r9'),(0x68cda14,'mov','rsi, rdx'),(0x68cdb96,'xor','r13d, r13d'),
            (0x68cdc99,'xor','ecx, ecx'),(0x68cdca2,'call','0x3d60'),(0x68cdca9,'je','0x68cdcc7'),
            (0x68cdcb2,'mov','ecx, 1'),(0x68cdcba,'call','0x3d60'),(0x68cdcbf,'mov','dword ptr [rbp + 0xc0], eax'),
            (0x68cdcc7,'mov','dword ptr [rbp + 0xc0], r13d'),(0x68cdf80,'mov','ecx, 0xf'),(0x68cdf8f,'jle','0x68ce04b'),
            (0x68cdfac,'call','0x68c4600'),(0x68ce019,'mov','ecx, 0xf'),(0x68ce026,'mov','r9d, dword ptr [rbp + 0xc0]'),
            (0x68ce02d,'mov','ecx, 1'),(0x68ce03c,'mov','dword ptr [rsp + 0x20], eax'),(0x68ce040,'call','0x56c720'),
            (0x68ce045,'movaps','xmm12, xmm0'),(0x68ce04b,'movaps','xmm12, xmm8'),(0x68ce0fb,'mulss','xmm7, xmm12'),(0x68ce100,'mulss','xmm7, xmm1'),
            (0x68c7ac5,'mov','rbx, rcx'),(0x68c7b54,'xor','ecx, ecx'),(0x68c7b56,'mov','r8, rbx'),(0x68c7b5e,'call','0x3d60'),
            (0x68c7b6a,'mov','edi, eax'),(0x68c7b88,'mov','dword ptr [rcx + 0x190], edi'),(0x68d688a,'mov','qword ptr [rdx + 0x188], rbx'),
            (0x1de264a,'jmp','0x1e04fd0'),(0x1e078d1,'mov','edx, 8'),(0x1e078ee,'call','0x10b51b0'),(0x1e07903,'call','0xbc91800'),
            (0x1e07916,'lea','rdi, [rsi + 0x20]'),(0x1e07920,'cmp','eax, dword ptr [rsi + 0x18]'),(0x1e07931,'mov','ebp, dword ptr [rdi]'),
            (0x1e07943,'mov','ecx, ebp'),(0x1e07945,'call','0x68c5470'),(0x1e0794c,'add','rdi, 4'),(0x1e07952,'jmp','0x1e07920'),
            (0x1de1b83,'jmp','0x1e07980'),(0x1e07a49,'jmp','0x68c8220'),(0x68d6597,'jmp','0x8fb1100'),
            (0x68cad01,'mov','ecx, dword ptr [rcx + 0x190]'),(0x68cad07,'call','0x68d6500'),(0x68cad0e,'jne','0x68cad48'),
            (0x68ccb5b,'mov','edi, dword ptr [rax + 0x190]'),(0x68ccbde,'mov','edx, edi'),(0x68ccbe0,'call','0x8fb1100'),(0x68ccbe7,'jne','0x68ccc27'),
            (0x68ce0e8,'mov','ebx, dword ptr [rax + 0x190]'),(0x68ce185,'mov','edx, ebx'),(0x68ce187,'call','0x8fb1100'),(0x68ce18e,'jne','0x68ce1cf'),
            (0x68c466a,'mov','rax, qword ptr [rax + 8]'),(0x1e07aa3,'call','0x1ddcca0'),(0x1ddccfa,'mov','rax, qword ptr [rax + 0x30]'),
            (0x1e07aad,'movss','xmm0, dword ptr [rax + 0x6e8]'),(0x68cad5c,'mulss','xmm6, xmm14'),
            (0x68ccc20,'mulss','xmm0, xmm7'),(0x68ce1cb,'mulss','xmm6, xmm7')]:operation(site,op,args)
        for site in (0x68c54ed,0x68c8296,0x68d657d,0x68ccbc7,0x68ce16e):operation(site,'mov','rcx, qword ptr [rax + 0x188]')
        for site in (0x68cad27,0x68ccbff,0x68ce1a7):
            operation(site,'call','0x68c4600')
            operation(site+17,'xor','ecx, ecx')
            operation(site+22,'call','0x2aae0')
        # WorldModeProvider slot 3 is applied at the base, before defence or collision factors.
        check(mapping['get_WorldModeProvider']==0x68d95b0 and slots[start+9]==0x68dc330,'world mode accessors')
        check(list(main[58587:58593])==[0x1e0f710,0x1e0f780,0x1e0f6a0,0x1e0f4a0,0x1e0f830,0x1e0f7f0],'world mode adapter')
        check(main[52358]==0x1ae4250 and main[52343]==0x1adff90,'mode state reader and writer')
        for sites in [(0x68d95dc,0x68c52ac),(0x68dc361,0x1dee4b1),(0x1e052f7,0x1e0f855),
                      (0x68c9a22,0x68cde49),(0x1e0f5a9,0x1ae4275,0x17e7a5c,0x19187a1),
                      (0x1e0f810,0x1e0f5d0,0x1e0f614,0x1e0f662),(0x3e4e08a,0x3e4e81a,0x3e4dd8a)]:
            check(len({site+7+instructions(site,7)[0].disp for site in sites})==1,'mode reference '+hex(sites[0]))
        for site,op,args in [
            (0x1e0531c,'call','0x1dee480'),(0x1dee4f6,'mov','qword ptr [rax + 0x20], rbx'),
            (0x68dc3a6,'mov','qword ptr [rax + 0x20], rbx'),(0x68d961a,'mov','rax, qword ptr [rax + 0x20]'),
            (0x68c52ea,'mov','rax, qword ptr [rax + 0x20]'),(0x68c92d1,'mov','r14, r8'),(0x68cda11,'mov','r12, r8'),
            (0x68c9a0f,'call','0x68c5280'),(0x68c9a29,'mov','ecx, 3'),(0x68c9a2e,'mov','r9, r14'),(0x68c9a34,'call','0x56c680'),
            (0x68c9a39,'movaps','xmm6, xmm0'),(0x68c9a72,'mulss','xmm10, xmm6'),(0x68c9a7e,'movss','dword ptr [rbp - 0x44], xmm10'),
            (0x68cde36,'call','0x68c5280'),(0x68cde50,'mov','ecx, 3'),(0x68cde55,'mov','r9, r12'),(0x68cde5b,'call','0x56c680'),
            (0x68cde78,'mulss','xmm6, xmm0'),(0x1e0f4b1,'mov','rbx, rdx'),(0x1e0f52b,'je','0x1e0f67f'),
            (0x1e0f587,'jne','0x1e0f67f'),(0x1e0f5c1,'mov','eax, dword ptr [rbx + 0x228]'),
            (0x1e0f5c7,'cmp','eax, 3'),(0x1e0f5ca,'jne','0x1e0f67f'),(0x1e0f81e,'mov','dword ptr [rcx], 0xbf800000'),
            (0x1e0f5f6,'comiss','xmm0, dword ptr [rax]'),(0x1e0f5f9,'jbe','0x1e0f654'),(0x1e0f604,'call','0x3e67f50'),
            (0x1e0f60d,'call','0x3e676c0'),(0x1e0f649,'movss','dword ptr [rax], xmm0'),(0x1e0f670,'movss','xmm0, dword ptr [rax]'),
            (0x1ae4291,'mov','eax, dword ptr [rbx + 0x228]'),(0x1adffaa,'mov','edi, edx'),(0x1ae0106,'mov','dword ptr [rbx + 0x228], edi'),
            (0x1ae1c99,'cmp','dword ptr [rbx + 0x228], 2'),(0x1ae1ca8,'jne','0x1ae2044'),
            (0x1ae1ce1,'mov','edx, 3'),(0x1ae1ce9,'call','0x1adff90'),(0x1ae1d39,'mov','eax, dword ptr [rdi + 0x4bc]'),
            (0x1ae1d4a,'call','0x3e4e010'),(0x3e4e0a4,'mov','r8d, 0x19'),(0x3e4e0b4,'jmp','0xa43e690'),
            (0x1ae005d,'cmp','dword ptr [rbx + 0x228], 3'),(0x1ae0066,'cmp','edi, 1'),(0x1ae0070,'call','0x1ae0fc0'),
            (0x1ae1029,'cmp','dword ptr [rbx + 0x228], 3'),(0x1ae1038,'jne','0x1ae1373'),
            (0x1ae1071,'mov','edx, 2'),(0x1ae1079,'call','0x1adff90'),(0x68caa6b,'mulss','xmm6, xmm2'),
            (0x68caa6f,'mulss','xmm6, xmm1'),(0x68caa73,'mulss','xmm6, xmm0')]:operation(site,op,args)
        for site,op,value in [(0x1e0f641,'divss',10000),(0x1e0f67f,'movss',1)]:
            i=instructions(site,8)[0]
            check(i.mnemonic==op and struct.unpack('<f',pe.get_data(i.address+i.size+i.disp,4))[0]==value,'mode multiplier')
        operation(0x68d58ce,'mov','rsi, rcx')
        operation(0x68d5b97,'mov','ecx, 4')
        operation(0x68d5b9c,'mov','r8, rsi')
        operation(0x68d6223,'mov','r8, rsi')
        check(0x68d5b97+instructions(0x68d5b90,7)[0].disp==0x68d621e+instructions(0x68d6217,7)[0].disp,'same damage interface')
        locate('DamageElementBase','get_useOneBreak',132,0x190ad10)
        locate('DamageElementBase','set_useOneBreak',132,0x190b1a0)
        locate('DamageElement','Parse',132,0x190c750)
        locate('DamageElement','OnReset_Internal',132,0x190c310)
        operation(0x190c997,'call','0x3cbdfe0')
        operation(0x3cbe052,'mov','edx, 0x123')
        operation(0x190c9a3,'movzx','ebx, al')
        for addr in [0x190c9d8,0x190b1f1]:operation(addr,'mov','byte ptr [rdi + 0x31c], bl')
        operation(0x190ad51,'movzx','eax, byte ptr [rbx + 0x31c]')
        operation(0x190c3cf,'mov','byte ptr [rbx + 0x31c], 0')
        operation(0x1b1810c,'call','0x3e4dd10')
        operation(0x3e4dda4,'mov','r8d, 0xf')
        operation(0x1a6cbb2,'cmp','dword ptr [rsi + 0xa0], 0x12')
        operation(0x1a6cbb9,'je','0x1a6d32b')
        for addr in (0x1a6d350,0x1a6d38e):operation(addr,'call','0x1806650')
        check(struct.unpack('<f',pe.get_data(0x1a6d35d+instructions(0x1a6d355,8)[0].disp,4))[0]==1,'pre-break margin')
        operation(0x1a6d393,'subss','xmm0, xmm6')
        operation(0x1a6d39c,'call','0x1ac3be0')
        operation(0x1a6d4c1,'call','0x18042a0')
        operation(0x1a6d546,'mov','byte ptr [rbx + 0x59], 1')
        operation(0x1803691,'mov','byte ptr [rdi + 0x59], bl')
        operation(0x180446e,'jbe','0x1804474')
        operation(0x1804470,'mov','byte ptr [rbx + 0x59], 0')
        operation(0x17475ba,'mov','dword ptr [rcx + 0xe8], 0xdf')
        operation(0x1e0770a,'mov','ebx, dword ptr [rax + 0xe8]')
        operation(0x1e0776e,'mov','dword ptr [rax + 0x16c], ebx')
        for addr,slot in [(0x68d61f8,27),(0x68d621e,2),(0x68d623a,26),(0x68d6258,28),(0x68d6273,25),(0x68d62c2,29)]:
            operation(addr,'mov',f'ecx, {hex(slot) if slot>9 else slot}')
        # The implementation table is not the interface vtable. Match the local group,
        # its field readers and their method references independently of the setter.
        check(list(main[45075:45080])==[0x17dcf30,0x17dcc20,0x17dc190,0x17dbbf0,0x17dc650],'weakness adapter group')
        for ref,sites in [(0x10e98f88,(0x1806cc5,0x17dcfdc)),(0x10e8ab68,(0x1805745,0x17dc23c)),
                          (0x10e8d908,(0x1805a85,0x17dc6fc)),(0x10e89498,(0x1805595,))]:
            for site in sites:
                ins=instructions(site,7)[0]
                check(ins.mnemonic=='mov' and site+ins.size+ins.disp==ref,'weakness reader '+hex(site))
        operation(0x17dbc71,'mov','rax, qword ptr [rbx + 0x290]')
        operation(0x17dbc87,'jmp','0x1828460')
        operation(0x18284a1,'cmp','dword ptr [rbx + 0x64], 0')
        operation(0x18284a5,'sete','al')
        for site in [0x193174e,0x1932196,0x19324d8,0x1934956]: operation(site,'call','0x1826590')
        operation(0x1932fb1,'call','0x3da31e0')
        operation(0x1932fc6,'call','0x3da20e0')
        for site in [0x17f520f,0x180701f]: operation(site,'mov','dword ptr [rdi + 0xd8], ebx')
        operation(0x1803bbe,'movss','dword ptr [rbx + 0x4c], xmm0')
        operation(0x1804349,'jne','0x18043c7')
        operation(0x180446b,'comiss','xmm6, xmm0')
        operation(0x68d620f,'test','al, al')
        operation(0x68d6211,'je','0x68d62bb')
        operation(0x68d622d,'je','0x68d62bb')
        operation(0x68d6260,'movaps','xmm6, xmm0')
        operation(0x68d6280,'comiss','xmm6, xmm0')
        operation(0x68d62a4,'call','0x17168a0')
        operation(0x68d626a,'jne','0x68d62ab')
        operation(0x68d6283,'ja','0x68d62ab')
        operation(0x68d62b6,'xorps','xmm6, xmm6')
        operation(0x68d62d1,'jne','0x68d630c')
        operation(0x68d6308,'subss','xmm6, xmm0')
        operation(0x68d6454,'mov','byte ptr [rsp + 0x20], r15b')
        operation(0x68d645c,'call','0x56c860')
        # The number of missing slots changes inside SkillPlayer. Use two local runs.
        ordinary,=[m for m in methods if m['owner']==WORLD+'SkillPlayer' and m['name']=='Start'
                and list(m['params'])==['CustomBattleVerifyInfo']]
        entry=main[int(ordinary['token'],16)-0x06000001-160]
        check(entry==0x1aa1b20 and entry in starts,'SkillPlayer.Start overload')
        gameplay['SkillPlayer.Start(CustomBattleVerifyInfo)']=hex(entry)
        # Initialization, ordinary start, trigger start: the two fallback keys differ.
        for site,op,args in [
            (0x1aa176d,'mov','rcx, qword ptr [rsi + 0x38]'),(0x1aa1784,'mov','edx, ebp'),
            (0x1aa178b,'mov','rbx, qword ptr [rsi + 0x40]'),(0x1aa1796,'call','0x3d63720'),(0x1aa17ae,'mov','edx, eax'),
            (0x3d62576,'mov','edx, 0xd'),(0x1aa1c28,'jne','0x1aa1c61'),(0x1aa1c3e,'mov','edx, dword ptr [rbx + 0x24]'),
            (0x1aa1c46,'mov','qword ptr [rbx + 0x30], rax'),(0x1aa1c59,'mov','dword ptr [rbx + 0x28], eax'),
            (0x1aa1ce9,'mov','eax, dword ptr [rdi + 0xfc]'),(0x1aa2331,'mov','eax, dword ptr [rsi + 0xfc]'),
            (0x1aa2347,'add','edx, edi'),(0x1aa1d15,'je','0x1aa1d21'),(0x1aa235c,'je','0x1aa2365'),
            (0x1aa1d35,'xor','edx, edx'),(0x1aa2379,'mov','edx, edi')]: operation(site,op,args)
        for site in [0x1aa1786,0x1aa17b3]: operation(site,'call','0x7fafc20')
        for site in [0x1aa1c21,0x1aa226d]: operation(site,'call','0x3d62530')
        for site in [0x1aa1c2a,0x1aa2276,0x1aa1d21,0x1aa2365]: operation(site,'mov','rcx, qword ptr [rbx + 0x38]')
        for site in [0x1aa1c41,0x1aa1d37,0x1aa237b]: operation(site,'call','0x7f9dc90')
        for site in [0x1aa1cef,0x1aa2337]: operation(site,'mov','rcx, qword ptr [rbx + 0x40]')
        for site in [0x1aa1cfc,0x1aa2344]: operation(site,'imul','edx, eax, 0x64')
        for site in [0x1aa1d0e,0x1aa2355]: operation(site,'call','0x7faa160')
        for site in [0x1aa1dc5,0x1aa240c]: operation(site,'mov','rax, qword ptr [r8 + 0x1c8]')
        for site in [0x1aa1de3,0x1aa242a]: operation(site,'call','rax')
        for name,entry in [('get_skillIndex',0x1aa3000),('get_subSkillCount',0x1aa3050),
                           ('get_currentSubSkillIndex',0x1aa2f10),('get_subSkillPlayer',0x1aa30c0),
                           ('get_interruptReplay',0x1aa2f60),('set_interruptReplay',0x1aa3160),
                           ('Initialize',0x1aa13e0),('StartFromTrigger',0x1aa2090)]:
            locate('SkillPlayer',name,160,entry)
        for name,entry in [('GetIndexBySubSkillId',0x1aa1140),('Stop',0x1aa2630),('Update',0x1aa2d70),
                           ('Dispatch',0x1aa10b0),('SwitchSkillIndex',0x1aa2cd0),('IsInSkill',0x1aa1840),
                           ('GetSkillPlayer',0x1aa1350),('get_objIndex',0x1aa2fb0),('get_version',0x1aa3110)]:
            locate('SkillPlayer',name,164,entry)
        operation(0x1aa3041,'mov','eax, dword ptr [rbx + 0x24]')
        operation(0x1aa2f51,'mov','eax, dword ptr [rbx + 0x28]')
        operation(0x1aa3101,'mov','rax, qword ptr [rbx + 0x30]')
        operation(0x1aa2fa1,'movzx','eax, byte ptr [rbx + 0x54]')
        operation(0x1aa31b1,'mov','byte ptr [rdi + 0x54], bl')
        operation(0x1aa30b2,'jmp','0x7d96590')
        operation(0x1aa2d3b,'call','0x7d96590')
        operation(0x1aa2d40,'dec','eax')
        operation(0x1aa2d44,'js','0x1aa2d58')
        operation(0x1aa2d48,'jle','0x1aa2d5a')
        operation(0x1aa2d4a,'mov','dword ptr [rdi + 0x24], eax')
        operation(0x1aa2d58,'xor','ebx, ebx')
        operation(0x1aa2d5a,'mov','dword ptr [rdi + 0x24], ebx')
        operation(0x1aa12e6,'cmp','eax, esi')
        operation(0x1aa1332,'xor','eax, eax')
        operation(0x1aa2187,'xor','r13d, r13d')
        operation(0x1aa223d,'cmp','dword ptr [rbx + 0x24], r13d')
        operation(0x1aa2241,'je','0x1aa2246')
        operation(0x1aa2243,'mov','edi, dword ptr [rbx + 0x24]')
        operation(0x1aa224b,'call','0x1aa3050')
        operation(0x1aa2291,'mov','qword ptr [rbx + 0x30], rax')
        operation(0x1aa22a1,'mov','dword ptr [rbx + 0x28], edi')
        operation(0x1aa2390,'mov','dword ptr [rbx + 0x28], r13d')
        operation(0x1aa1881,'cmp','qword ptr [rbx + 0x30], 0')
        operation(0x1aa26b1,'mov','qword ptr [rbx + 0x30], 0')
        for addr in [0x1aa110f,0x1aa2dc2]: operation(addr,'mov','rcx, qword ptr [rbx + 0x30]')
        operation(0x1aa2dc9,'je','0x1aa2de1')
        operation(0x1aa2dce,'movaps','xmm1, xmm6')
        operation(0x1aa2ddf,'call','rax')
        # Independent callers stop the active player, update it, or select a future index.
        for addr,target in [(0x19c9e2b,0x1aa1840),(0x19c9e42,0x1aa2630),(0x19d772b,0x1aa1840),
                            (0x19d773d,0x1aa2d70),(0x19ccbd6,0x1aa2cd0),(0x19ccc12,0x1aa1b20),
                            (0x20796b1,0x1aa1140),(0x19cfa76,0x1aa2090)]:
            operation(addr,'call',hex(target))
        for name,entry in [('InnerCheck_RectToCircle',0x20257e0),('InnerCheck_CircleToCircle',0x2025680),
                           ('PointDistanceToRectSquared',0x202a6c0),('InnerCheck_SectorToCircle',0x2025ec0),
                           ('isInsideSector',0x202b370),('LineSphere',0x202a4d0),('FindNearestPointOnLine',0x2024430)]:
            locate('CollisionUtility',name,207,entry)
        for addr,target in [(0x20258bc,0x202a6c0),(0x20258e2,0x181f820),(0x2025730,0x181f330),
                            (0x202576b,0x6537b20),(0x202577c,0x181f820),(0x6537bc2,0x6537be0),
                            (0x6537c7d,0x181f8b0),(0x6537c9c,0x181f820),(0x6537cd0,0x181f820),
                            (0x6537cde,0x181f330),(0x2026078,0x202b370),(0x20260d3,0x202a4d0),(0x202a610,0x2024430)]:
            operation(addr,'call',hex(target))
        operation(0x181f386,'add','rbx, rdi')
        operation(0x181f906,'sub','rbx, rdi')
        operation(0x181f877,'sar','rbx, 0x10')
        for addr in (0x20257bf,0x2025925): operation(addr,'setl','al')
        # Match the actual tokens, not the ordinal in the exported list (one gap before ConfigureDynamicToughness).
        locate('AliveProperty','ChangeProperty',129,0x17fd0e0)
        initial,=[m for m in methods if m['owner']==WORLD+'AliveProperty' and m['name']=='SetBaseAttribute' and 'AttrInfo' in m['params'][0]]
        check(main[int(initial['token'],16)-0x06000001-129]==0x1802c00 and 0x1802c00 in starts,'SetBaseAttribute AttrInfo')
        gameplay['AliveProperty.SetBaseAttribute(AttrInfo)']='0x1802c00'
        for addr,target in [(0x1802f38,0x1809c40),(0x1802f78,0x1809cf0),(0x1802fb6,0x1809da0)]: operation(addr,'call',hex(target))
        for addr in (0x1809cde,0x1809d8e,0x1809e3e): operation(addr,'jmp','0x18091c0')
        operation(0x18089cf,'movss','xmm8, dword ptr [rbx + 0x44]')
        operation(0x1aa1120,'call','0x1a90a70')
        operation(0x1a90b29,'mov','rcx, qword ptr [rbp + 0x40]')
        operation(0x1a90bb3,'call','r8')
        operation(0x1a90c22,'inc','esi')
        operation(0x1a90c2b,'jmp','0x1a90b20')
        groups={
            ('AliveProperty',129):{
                'get_skillMinCdPer':0x1806950,'SetSkillMinCdPer':0x1803bd0,'get_weaknessPoint':0x1806ca0,
                'get_weaknessPointMax':0x1806c40,'get_preBreakThreshold':0x1806650,'get_lockBreakWeakPoint':0x1805a60,
                'get_forceBreak':0x1805720,'get_dynamicToughnessEnabled':0x1805570,'SetForceBreak':0x1803640,'SetLockBreakWeakPoint':0x1803a70,
                'SetPreBreakThresholdPercent':0x1803b60,'SetWeaknessPoint':0x18042a0,'SetHp':0x18037c0,
                'SetSp':0x1803c60,'get_maxSp':0x1806590,'GetBattlePropertyCurrentValue':0x17fe7a0,
                'GetBattlePropertyData':0x17fe8c0,'AddShield':0x17fc200,'UpdateShieldInterruptLevel':0x1804850,
                'ConfigureDynamicToughness':0x17fe320,'IncreaseDynamicToughness':0x1800000,
                'RecoverDynamicToughnessBreakCount':0x1801330,'ApplyDynamicToughnessByBreakCount':0x17fcdb0,
                'ResetDynamicToughness':0x18026f0,'SetDynamicToughnessRate':0x1803550},
            ('BattlePropertyData',129):{'GetPropertyValue':0x1808870,'RefreshBaseProperty':0x18091c0,
                'Lens.Framework.Utility.IBattlePropertyData.get_externalBaseProperty':0x1808d80,
                'Lens.Framework.Utility.IBattlePropertyData.get_externalExtraValue':0x1808e00,
                'Lens.Framework.Utility.IBattlePropertyData.get_externalPercentValue':0x1808e80,
                'Lens.Framework.Utility.IBattlePropertyData.get_baseValue':0x1808d00,
                'SetExternalBaseProperty':0x1809c40,'SetExternalExtraValue':0x1809cf0,'SetExternalPercentValue':0x1809da0,
                'SetDynamicChangePercent':0x1809a40,'SetDynamicExtraChangeValue':0x1809b40,'SetDynamicBaseChangeValue':0x1809940},
            ('DamageElementBase',132):{'RecoverSP':0x1909c10,'AddToExistElements':0x19075d0},
            ('SnapshotPropertyManager',199):{'GetBattlePropertyCurrentValue':0x1fb6ce0,'GetValue':0x1fb7eb0,
                'GetSnapshot':0x1fb7bf0,'GetBaseValue':0x1fb6b80,'GetSnapshotBaseValue':0x1fb7a80,
                'GetExternalBaseValue':0x1fb7450,'GetExternalExtraValue':0x1fb75b0,'GetExternalPercentValue':0x1fb7710,
                'GetConsumeElementPackCount':0x1fb7030,
                'LogSnapshotReadMiss':0x1fb83b0,'GetShieldOutput':0x1fb7980,'GetSp':0x1fb7da0},
            ('BaseElement',134):{'get_free':0x18bbac0,'set_free':0x18bd5b0,'get_totalTime':0x18bc9c0,'get_duration':0x18bb4f0,'get_beginLocalTime':0x18bb150,
                'get_endTime':0x18bb800,'get_forever':0x18bba70,'get_combineNumber':0x18bb290,'get_combineType':0x18bb2e0,
                'CheckIsForever':0x18ae270,'CheckIsForeverFloat':0x18ae190,'RefreshDuration':0x18b8be0,
                'RefreshTotalTime':0x18b8c70,'Update':0x18ba940,'Combine':0x18af250,'get_isPause':0x18bbd90,'SetPause':0x18b9d80},
            ('BaseElement',136):{'SetLayer':0x18b9cf0,'HandleSetLayer':0x18b4890,'OnLayerDecreased':0x18b4610},
            ('BaseElement',137):{'ExecuteElementEvent':0x18b35e0,'Lens.Framework.Utility.IFormulaElement.get_free':0x18b6c50},
            ('AreaElement',132):{'get_areaParams':0x18e8300,'Parse':0x18e7dd0,'OnInitTotalTime':0x18e7900,
                'Execute':0x18e70a0,'Check':0x18e4700,'Clear':0x18e6500,'OnUpdate':0x18e7d40,'OnReset_Internal':0x18e7a20},
            ('BuffElement',132):{'Execute':0x18eceb0,'Combine':0x18ea3f0,'DecreaseLayer':0x18eb570,
                'OnInitTotalTime':0x18ed450,'Update':0x18eef80,'RemoveBuffEffect':0x18eeb70,'get_pauseWhenExecutorLeave':0x18ef240,
                'get_numberLayers':0x18ef1f0,'set_numberLayers':0x18ef290,'SetChildElement':0x18eee60,'OnReset_Internal':0x18ed9f0,
                'ExcuteBuffEffect':0x18eb740,'ExecuteInjectElements':0x18ec2b0,'ExecuteConditionElement':0x18eb9e0},
            ('ChangePropertyElement',132):{'Execute':0x18f54b0,'Combine':0x18f4c30,'DecreaseLayer':0x18f51f0,'OnInitTotalTime':0x18f6c60,
                'BuildDefaultConditiuon':0x18f3c40,'BuildConditionArray':0x18f3a80,'AddFullPropertyArrayObjs':0x18f2ea0,
                'AddBattlePropertyArrayObjs':0x18f2820,'IsRuntimeDataDifferent':0x18f5ba0,
                'StartCalculateDamage':0x18f9090,'EndCalculateDamage':0x18f53d0},
            ('ElementMonitorManager',182):{'LateUpdate':0x1ea6090,'DispatchElementEvents':0x1ea4e50,
                'DispatchStackPointEvents':0x1ea58d0,'DispatchUIEvents':0x1ea5c30,
                'NotifyStackPointChange':0x1ea62c0,'NotifyStackExecute':0x1ea6130},
            ('SummonCounterData',132):{'AddSummon':0x18492a0,'GetAndRemoveEarlyEntity':0x1849460},
            ('BulletShootManager',182):{'Update':0x1dff670,'UpdateBulletShoot':0x1dff3d0,'ExitGame':0x1dfeda0,'Clear':0x1dfe600},
            ('RingBulletShoot',130):{'get_IsEmpty':0x17c63d0,'Shot':0x17c5e00,'OnInit':0x17c52f0,'OnStartShot':0x17c5650,'OnShot':0x17c55a0,
                'GenerateValidatedPoints':0x17c4760,'ValidatePoint':0x17c5f90,'ShotBullet':0x17c57b0}}
        for (owner,delta),members in groups.items():
            for name,entry in members.items(): locate(owner,name,delta,entry)
        clone,=[m for m in methods if m['owner']==WORLD+'AliveProperty' and m['name']=='CloneBattlePropertyTo'
                and 'SimplePropertyData' in m['params'][0]]
        entry=main[int(clone['token'],16)-0x06000001-129]
        check(entry==0x17fda90 and entry in starts,'snapshot dictionary overload')
        gameplay['AliveProperty.CloneBattlePropertyTo(SimplePropertyData)']=hex(entry)
        # The dictionary stores the captured +44 at SimplePropertyData +0xc, separate from current value.
        for site,callee in [(0x1fb6364,0x1fb7bf0),(0x1fb7ce2,0x1fb9100),(0x1fb964b,entry),
                            (0x1e0e165,0x1fb6b80),(0x1e0e305,0x1fb7030),
                            (0x1fb7d46,0x1fb9bb0),(0x1fba14d,entry),(0x17fdd3e,0x17f53c0),
                            (0x17fdf13,0x80eaa80),(0x1fb6cb5,0x80f61b0)]:
            operation(site,'call',hex(callee))
        operation(0x17f5401,'movss','xmm0, dword ptr [rbx + 0x44]')
        operation(0x17fdd43,'movss','dword ptr [rsp + 0x2c], xmm0')
        operation(0x17fde5e,'movaps','xmm8, xmmword ptr [rsp + 0x20]')
        operation(0x17fded5,'movaps','xmmword ptr [rsp + 0x100], xmm8')
        operation(0x17fdf08,'lea','r8, [rsp + 0x100]')
        operation(0x1fb6cae,'lea','r8, [rsp + 0x40]')
        operation(0x1fb6c9e,'mov','rcx, qword ptr [rax + 0x18]')
        for site in [0x1fb9638,0x1fba13a]:operation(site,'lea','rdx, [rsi + 0x18]')
        for site,offset in [(0x1fb758a,0x40),(0x1fb76ea,0x44),(0x1fb784a,0x48),(0x1fb6cba,0x4c),(0x1fb7b21,0x2c)]:
            operation(site,'movss',f'xmm0, dword ptr [rsp + {hex(offset)}]')
        operation(0x1fb6cc5,'xorps','xmm0, xmm0')
        # AreaElement: immediate check, countdown reset (no carried remainder), membership and child lists.
        for site,callee in [(0x18e7131,0x18b37a0),(0x18e7559,0x18e4700),(0x18e7dbb,0x18e4700),
                            (0x18e49ca,0x3d72980),(0x18e7960,0x3d729e0),(0x18e798e,0x18ae270),
                            (0x18e58b4,0x3d72e20),(0x18e58ff,0x3d72cd0),(0x18e5922,0x95857b0),(0x18e5949,0x95857b0),
                            (0x18e598c,0x3d72a40),(0x18e5fb1,0x3d72ab0),(0x18e57a6,0x18a14c0),(0x18e693d,0x18a14c0)]:
            operation(site,'call',hex(callee))
        for site,offset in [(0x3d729c6,0x98),(0x3d72a26,0x9c),(0x3d72e66,0xaa),(0x3d72d16,0xab),(0x3d72a94,0x50),(0x3d72b04,0x4c)]:
            operation(site,'mov',f'edx, {hex(offset)}')
        op=instructions(0x18e49d6,15)[0]
        check(op.mnemonic=='divss' and struct.unpack('<f',pe.get_data(op.address+op.size+op.disp,4))[0]==1000,'area interval unit')
        operation(0x18e49de,'movss','dword ptr [rsi + 0x2a0], xmm0')
        operation(0x18e7d9a,'movss','xmm1, dword ptr [rbx + 0x2a0]')
        operation(0x18e7da5,'subss','xmm1, xmm6')
        operation(0x18e7da9,'comiss','xmm0, xmm1')
        operation(0x18e7dac,'movss','dword ptr [rbx + 0x2a0], xmm1')
        operation(0x18e7db4,'jb','0x18e7dc0')
        operation(0x18e5906,'je','0x18e592f')
        operation(0x18e5929,'jne','0x18e5840')
        operation(0x18e5950,'jne','0x18e5971')
        for site in [0x18e5908,0x18e592f,0x18e5952]: operation(site,'mov','rcx, qword ptr [rsi + 0x290]')
        for site in [0x18e5dd2,0x18e63ba]: operation(site,'mov','r9, qword ptr [r8 + 0x408]')
        for site in [0x18e5de6,0x18e63ce]: operation(site,'call','r9')
        operation(0x18e5e95,'mov','r14, qword ptr [rsi + 0x298]')
        operation(0x18e56da,'mov','rax, qword ptr [rsi + 0x298]')
        operation(0x18e688f,'mov','rax, qword ptr [rbx + 0x298]')
        # Elapsed time, predicted end, and the independently managed visual effect list.
        for site,offset in [(0x18bca01,0x11c),(0x18bb191,0x124),(0x18bb531,0x130)]:
            operation(site,'movss',f'xmm0, dword ptr [rbx + {hex(offset)}]')
        for site,offset in [(0x18b8cec,0x11c),(0x18b8c5c,0x130),(0x18baa21,0x130),(0x189a8b2,0x11c)]:
            operation(site,'movss',f'dword ptr [rbx + {hex(offset)}], xmm6')
        for site,value in [(0x18ae1e2,-1),(0x18ae1ed,114514),(0x18bb933,1)]:
            op=instructions(site,15)[0]
            check(op.mnemonic==('addss' if value==1 else 'ucomiss') and
                  struct.unpack('<f',pe.get_data(site+op.size+op.disp,4))[0]==value,'forever constant')
        for site in [0x18ed4de,0x18f6cee]:operation(site,'call','0x18ae270')
        for site in [0x18ed4e5,0x18f6cf5]:operation(site,'mov','ecx, 0x3e8')
        for site in [0x18ed553,0x18f6d63]:operation(site,'movss','dword ptr [rdi + 0x11c], xmm6')
        for site in [0x18bbab1,0x18bb875]:operation(site,'movzx','eax, byte ptr [rbx + 0x160]')
        for site,op,args in [
            (0x18ae2e9,'mov','ecx, 0xffffffff'),(0x18ae33b,'jne','0x18ae37e'),(0x18ae354,'mov','ecx, 0x1bf52'),
            (0x18ae36e,'jne','0x18ae37e'),(0x18ae3b5,'mov','byte ptr [rsi + 0x160], 1'),(0x18ae248,'mov','byte ptr [rbx + 0x160], 1'),
            (0x18bb880,'jne','0x18bb92e'),(0x18bb890,'call','0x1fdb390'),(0x18bb92e,'call','0x1fdb390'),
            (0x18bb8cf,'movss','xmm6, dword ptr [rbx + 0x11c]'),(0x18bb90b,'movss','xmm0, dword ptr [rbx + 0x130]'),
            (0x18bb913,'subss','xmm6, xmm0'),(0x18bb917,'addss','xmm6, xmm7'),
            (0x18ba9a9,'mulss','xmm7, xmm6'),(0x18ba9dd,'movss','xmm6, dword ptr [rbx + 0x130]'),(0x18ba9ec,'addss','xmm6, xmm7'),
            (0x18bbddb,'mov','rcx, qword ptr [rbx + 0x208]'),(0x18b9e2b,'mov','qword ptr [rbx + 0x208], rax'),
            (0x18ef281,'movzx','eax, byte ptr [rbx + 0x268]'),(0x18eeffd,'call','0x18ba940'),
            (0x18ef0ae,'comiss','xmm0, xmm6'),(0x18ef0b1,'jb','0x18ef0c0'),(0x18ef0bb,'call','0x18eeb70'),
            (0x18eef07,'mov','rsi, qword ptr [rdi + 0x250]'),(0x18edc6a,'mov','rdx, qword ptr [rdi + 0x250]'),
            (0x18edcc9,'mov','r15, qword ptr [rsp + 0x60]'),(0x18eddb9,'mov','rcx, r15'),(0x18eddbc,'call','0x18a1a10')]:
            operation(site,op,args)
        # DotDamageElement retains the old pulse counter on the fallback merge path.
        for site,op,args in [(0x1914348,'mov','dword ptr [rbx + 0x33c], 0'),(0x19144bf,'mov','dword ptr [rdi + 0x33c], ebx'),
            (0x1913f51,'mov','ebx, dword ptr [rsi + 0x33c]'),(0x1913f63,'mov','edi, dword ptr [rsi + 0x330]'),
            (0x1913f70,'lea','eax, [rbx + 1]'),(0x1913f76,'imul','eax, edi'),(0x1913f8b,'mov','ecx, 0x3e8'),
            (0x191400d,'mov','eax, dword ptr [rsi + 0x338]'),(0x1914013,'cmp','dword ptr [rsi + 0x33c], eax'),
            (0x1914024,'jmp','0x1914058'),(0x1912c39,'call','0x18bd5b0'),(0x1912cbd,'mov','ecx, 0x3b'),
            (0x1912d2e,'mov','eax, dword ptr [rdi + 0x108]'),(0x1912d36,'jge','0x1912dca'),(0x1912d43,'mov','ecx, 0x30'),
            (0x1912d50,'cmp','eax, 4'),(0x1912d53,'jne','0x1912dca'),(0x1912d72,'mov','ecx, 0xe'),
            (0x1912d86,'lea','esi, [rbx + rax]'),(0x1912dac,'call','0x651b190'),(0x1912dc7,'call','r9')]: operation(site,op,args)
        merge=instructions(0x1912bc0,0x220)
        check(all(i.disp not in (0x330,0x338,0x33c) for i in merge) and 0x1914470 not in calls(0x1912bc0,0x220),'dot counter reset')
        # All three Combine implementations compare ends before checking the layer limit.
        for base,slot,end,compare,skip,elapsed,add,write,reg in [
                (0x1912c2c,0x1912c4e,0x1912c6d,0x1912c72,0x1912cdc,0x1912cae,0x1912cca,0x1912cd7,'rdi'),
                (0x18ea497,0x18ea4f0,0x18ea509,0x18ea50e,0x18ea5ad,0x18ea54e,0x18ea59b,0x18ea5a8,'rbx'),
                (0x18f4ccf,0x18f4cf1,0x18f4d0b,0x18f4d10,0x18f4d7a,0x18f4d4c,0x18f4d68,0x18f4d75,'rdi')]:
            operation(base,'call','0x18af250');operation(slot,'mov','ecx, 0x39');operation(end,'call','0x18bb800')
            operation(compare,'comiss','xmm6, xmm0');operation(compare+3,'jbe',hex(skip))
            operation(elapsed,'movss',f'xmm6, dword ptr [{reg} + 0x130]')
            operation(add,'addss','xmm0, xmm6');operation(write,'call','0x189a860')
        for site,op,args in [(0x18ea593,'movss','xmm0, dword ptr [rsi + 0x11c]'),(0x18f4d5b,'mov','ecx, 0x3b'),
            (0x18bb2d1,'mov','eax, dword ptr [rbx + 0x108]'),(0x18ef231,'mov','eax, dword ptr [rbx + 0xac]'),
            (0x18ef2eb,'mov','dword ptr [rbx + 0xac], edi'),(0x18ea603,'lea','edx, [rax + r14]'),(0x18ea607,'call','0x18b4890'),
            (0x18b9d5c,'jmp','0x18b4890'),(0x18b4937,'mov','ebx, dword ptr [rdi + 0x108]'),(0x18b4955,'mov','edx, 1'),
            (0x18b495c,'call','0x651b130'),(0x651b17f,'cmovg','ebx, edi'),(0x18b499a,'call','0x651b190'),(0x651b1df,'cmovl','ebx, edi'),
            (0x18f4dcc,'mov','eax, dword ptr [rdi + 0x108]'),(0x18f4dd4,'jge','0x18f4ff7'),(0x18f4dee,'cmp','eax, 4'),
            (0x18f4df1,'jne','0x18f4ff7'),(0x18f4e43,'lea','edx, [rax + rbx]'),(0x18f4e96,'call','0x651b190')]:
            operation(site,op,args)
        # Shared notification includes the resulting layer count. It is not a depletion-only signal.
        for site,op,args in [
            (0x18eb60d,'call','0x18b2610'),(0x18f5285,'call','0x18b2610'),(0x18b25e4,'jmp','0x18b4610'),
            (0x18b4689,'mov','rax, qword ptr [rdx + 0xac8]'),(0x18b469e,'sub','edx, edi'),
            (0x18b46a3,'mov','rax, qword ptr [r8 + 0xad8]'),(0x18b46cb,'jg','0x18b4723'),(0x18b46d0,'xor','edx, edx'),
            (0x18b46e3,'call','rax'),(0x18b471c,'mov','byte ptr [rbx + 0x110], 1'),
            (0x18bbb01,'movzx','eax, byte ptr [rbx + 0x110]'),(0x18bd601,'mov','byte ptr [rdi + 0x110], bl'),
            (0x18b6cba,'movzx','eax, byte ptr [rbx + 0x110]'),(0x18a0533,'call','0x18b35e0'),
            (0x18b375f,'mov','dword ptr [rsp + 0x24], ebp'),(0x18b3780,'call','0x195fc20'),
            (0x18a05ec,'movzx','eax, byte ptr [rbx + 0x110]'),(0x18a05f5,'jne','0x189fd39'),
            (0x18b4740,'mov','ebp, eax'),(0x18b484e,'mov','dword ptr [rsp + 0x24], ebp'),
            (0x18b486f,'call','0x195fc20'),(0x18b49d5,'mov','r14d, eax'),(0x18b4ae8,'mov','dword ptr [rsp + 0x24], r14d'),
            (0x18b4b0a,'call','0x195fc20'),(0x195fca4,'call','0x8cd0ee0')]:operation(site,op,args)
        # BuffElement.ExecuteInjectElements walks both UObjectId arrays, including notDelElementData.
        operation(0x18ed16f,'call','0x18ec2b0')
        operation(0x18ec3e0,'lea','rcx, [rdi + 0x248]')
        operation(0x18ec940,'lea','rcx, [rdi + 0x24c]')
        operation(0x18ec95b,'jge','0x18ec391')
        operation(0x18ec974,'call','0x7d09610')
        operation(0x18ecdef,'call','r9')
        operation(0x18ece2b,'inc','dword ptr [rsp + 0x44]')
        operation(0x18ece2f,'jmp','0x18ec940')
        operation(0x17fe892,'call','0x1808870')
        operation(0x17fe897,'cmp','edi, 5')
        operation(0x17fe8a0,'cvttss2si','eax, xmm0')
        # Non-negative property operand: live data vs snapshot. Index 4 is not the current-value path.
        for site,callee in [(0x68c7c08,0x68d1470),(0x68d1daa,0x68c5760),(0x68c595b,0x68c7390),
                            (0x68c7508,0x6d40),(0x68c7582,0x68c8e60),(0x68c7607,0x2aae0),(0x68c7914,0x56c9a0)]:
            operation(site,'call',hex(callee))
        operation(0x68c74d3,'jne','0x68c7655')
        check(struct.unpack('<7I',pe.get_data(0x68c7a64,28))==(0x68c7543,0x68c758c,0x68c75ab,0x68c75cd,0x68c75ef,0x68c7611,0x68c7633),'live property indices')
        check(struct.unpack('<I',pe.get_data(0x68c7a80+16,4))[0]==0x68c783f,'snapshot index four')
        operation(0x68c75ff,'mov','ecx, 3')
        operation(0x68c787b,'mov','ecx, 4')
        for i,addr in enumerate((0x1808dea,0x1808e6a,0x1808eea,0x1808d6a)):
            operation(addr,'movss',f'xmm0, dword ptr [rbx + {hex(0x38+4*i)}]')
        operation(0x1809312,'movss','dword ptr [rbx + 0x44], xmm6')

        # Do not infer IDs from getter names: the heavy attack tag field actually holds 222.
        for site,offset,value in [(0x1e05a6e,0x90,21),(0x1e05ae0,0x94,22),(0x1e05dfe,0xb0,51),(0x1e05e70,0xb4,61),
                                  (0x1e06200,0xd4,222),(0x1e068ae,0x110,230),
                                  *((0x1e0643a+0x72*i,0xe8+4*i,125+i) for i in range(10))]:
            operation(site,'mov',f'dword ptr [rax + {hex(offset)}], {hex(value)}')
        operation(0x68d583f,'mov','eax, dword ptr [rcx + 0xd4]')
        operation(0x68d586d,'movaps','xmm0, xmm7')
        operation(0x68ca346,'mov','eax, dword ptr [rax + 0x90]')
        # Distinct from SkillDmgUp: both property queries pass IFormulaElement slot 8 (tags).
        slots=[x['name'].split('.')[-1] for x in methods if x['owner'].endswith('.BaseElement') and '.IFormulaElement.' in x['name']]
        check(slots[8]=='get_tags','formula element tags slot')
        locate('BaseElement','get_types',134,0x18bca10)
        locate('BaseElement','get_tags',134,0x18bc970)
        locate('BaseElement','Lens.Framework.Utility.IFormulaElement.get_tags',137,0x18b6d30)
        for addr in (0x18bc9b1,0x18b6d9a): operation(addr,'mov','rax, qword ptr [rbx + 0x170]')
        # DamageElement.Parse -> generic ParseBase. The same config array initializes types
        # and supplies each individual key appended to m_tags, independently of the bitset.
        for addr,target in [(0x190c8e8,0x76200e0),(0x76204de,0x3cbde30),(0x76204eb,0x189a8d0),
                (0x76209ff,0x181e980),(0x7620a13,0x3cbde30),(0x7620a28,0x7d0a380),(0x7620a42,0x54d0),
                (0x68ca800,0x68d1210),(0x68ca9f0,0x68d1210)]: operation(addr,'call',hex(target))
        operation(0x3cbde84,'mov','edx, 0x5c')
        operation(0x189a91f,'mov','dword ptr [rdi + 0xe4], ebx')
        operation(0x1e063c8,'mov','dword ptr [rax + 0xe4], 0xe5')
        operation(0x68ca7e3,'call','0x68c4c80')
        operation(0x68ca7f6,'mov','rdx, rsi')
        operation(0x68ce085,'call','0x68c4c80')
        operation(0x68ce09e,'mov','rdx, rsi')
        operation(0x68ce0a3,'call','0x68d1210')
        operation(0x1e06920,'mov','dword ptr [rax + 0x114], 0xe7')  # 231 is overload crit, not mastery
        operation(0x762093f,'mov','rcx, qword ptr [rdi + 0x170]')
        operation(0x181e9c1,'mov','rax, qword ptr [rbx + 0x170]')
        operation(0x7620a3d,'mov','edx, eax')
        operation(0x550f,'mov','dword ptr [r10 + r9*4 + 0x20], edx')
        operation(0x7620ab4,'jl','0x76209c0')
        for addr in (0x68d131c,0x68d1416): operation(addr,'mov','ecx, 8')
        operation(0x68d1343,'mov','qword ptr [rsp + 0x28], rsi')
        operation(0x68d143a,'mov','qword ptr [rsp + 0x38], rsi')
        operation(0x18f3ed7,'call','0x3d7f040')
        # Mode 1 adds to extra, mode 2 to percent, both with and without a tag list.
        operation(0x17fd267,'cmp','ebx, 1')
        operation(0x17fd26a,'jne','0x17fd3bc')
        operation(0x17fd3bc,'cmp','ebx, 2')
        for addr in (0x17fd32c,0x17fd3b2): operation(addr,'call','0x1809b40')
        for addr in (0x17fd47c,0x17fd514): operation(addr,'call','0x1809a40')
        for write,read,field in [(0x18099e5,0x180897b,0x48),(0x1809ae5,0x18089d5,0x58),(0x1809be5,0x18089ed,0x50)]:
            for addr in (write,read): operation(addr,'mov',f'rcx, qword ptr [rbx + {hex(field)}]')
        operation(0x1808a12,'addss','xmm8, xmm11')
        operation(0x1808a1a,'mulss','xmm8, xmm10')
        operation(0x1808a1f,'addss','xmm6, xmm8')
        operation(0x68d584d,'mov','r8, rsi')
        operation(0x68d585a,'call','0x68d1210')
        for addr in (0x180898e,0x18089e8,0x1808a04): operation(addr,'call','0x181bf50')
        # Start with key zero, then add each matched non-zero key (no early exit).
        operation(0x181c000,'xor','edx, edx')
        operation(0x181c005,'call','0x7f4ab30')
        operation(0x181c00e,'movss','xmm6, dword ptr [rsp + 0x50]')
        operation(0x181c020,'cmp','ebx, dword ptr [rdi + 0x18]')
        operation(0x181c038,'je','0x181c07d')
        operation(0x181c069,'mov','edx, eax')
        operation(0x181c06e,'call','0x7f4ab30')
        operation(0x181c075,'je','0x181c07d')
        operation(0x181c077,'addss','xmm6, dword ptr [rsp + 0x50]')
        operation(0x181c07f,'jmp','0x181c01b')
        operation(0x68ca36d,'movss','dword ptr [rbp - 0x5c], xmm0')
        operation(0x68cb15e,'jne','0x68cb5f2')
        operation(0x68c7d5f,'movaps','xmm6, xmm3')
        operation(0x68c7dfc,'cvttss2si','eax, xmm6')
        operation(0x68c815c,'addss','xmm0, xmm6')
        operation(0x68c8160,'mov','ecx, 0x18')
        operation(0x18038d6,'movss','dword ptr [rbx + 0x40], xmm6')
        # RBP is RSP + 0x100 here. Check both spellings up to the integer HP cache.
        category_access=[i.address for i in instructions(0x68c9f4b,0x68cafec-0x68c9f4b)
                         if '[rsp + 0x7c]' in i.op_str or '[rbp - 0x84]' in i.op_str]
        check(category_access==[0x68c9f4b],'category result read before HP rounding')
        category_reads=[i.address for i in instructions(0x68c9f4b,0x68cb37e-0x68c9f4b)
                        if i.op_str.endswith('dword ptr [rsp + 0x7c]') or '[rbp - 0x84]' in i.op_str]
        check(not category_reads,'category result unused before overwrite')

        for addr,target in [(0x68ca361,0x68d1210),(0x68caf0e,0x68d58b0),(0x68c816b,0x2a9a0),(0x190bf45,0x19075d0),
                (0x17fe892,0x1808870),
                (0x192d16b,0x192b1a0),(0x192b364,0x2042e00),(0x192d92d,0x17fc200),(0x192e25d,0x17fc200),
                (0x192b6b3,0x154d060),(0x192b6d7,0xbdd6550),
                (0x192b5a2,0x1fb6ce0),(0x192b5f5,0x1fb6ce0),(0x192b649,0x1fb6ce0),
                (0x1fb6fb2,0x1fb7eb0),(0x1fb7010,0x1fb83b0),(0x1e0e85f,0x1fb7980),
                (0x68d13e0,0x68d1070),(0x68d134f,0x56ca50),(0x68d1450,0x56cb00),
                (0x1806c95,0x17fe7a0),(0x1804331,0x17fe7a0),(0x1804462,0x17fe7a0),
                (0x1b1812f,0x1803b60),(0x1ac0801,0x17fe320),(0x1ac2d43,0x1800000),(0x1abfe73,0x1801330),
                (0x1ac1ac6,0x18026f0),(0x17fcf74,0x1803550),(0x18035ac,0x17fe8c0),(0x18035fe,0x1809a40),
                (0x18a5927,0x1909c10),(0x18a64c1,0x1909c10),(0x190a2e4,0x17fe7a0),(0x190a353,0x17fe7a0),
                (0x190a3e2,0x1fb6ce0),(0x190a42e,0x1fb6ce0),(0x1803de1,0x1806590),(0x19cf193,0x1803c60),
                (0x18ed0d2,0x18eb740),(0x18ed16f,0x18ec2b0),(0x18ed1f1,0x18eb9e0),(0x18eb71e,0x18eb740),
                (0x18ea6f7,0x18eb740),(0x18ea701,0x18ec2b0),(0x18ea70b,0x18eb9e0),
                (0x18f567e,0x18f3c40),(0x18f56a3,0x18f3a80),(0x18f3c06,0x18f2820),(0x18f3c0d,0x18f2ea0),
                (0x18f4f8f,0x18f5ba0),(0x18f5347,0x18f5ba0),(0x18f915e,0x18fc830),(0x18f5488,0x18fd1e0),
                (0x1ea60fa,0x1ea4e50),(0x1ea6116,0x1ea58d0),(0x1944ab3,0x1ea6130),(0x1945f68,0x1ea62c0),
                (0x184a166,0x18492a0),(0x184a1c0,0x18492a0),(0x18495df,0x92b1940),(0x17c54e4,0x17c55a0),
                (0x17c5618,0x17c4760),(0x17c4caa,0x17c5f90),(0x17c4dc2,0x17c57b0)]:
            operation(addr,'call',hex(target))
        for addr,target in [(0x1809cde,0x18091c0),(0x1809d8e,0x18091c0),(0x1809e3e,0x18091c0),
                            (0x1e0ea26,0x1fb7da0),(0x17dccb7,0x1806650),
                            (0x17fcd93,0x1804850),(0x1ea6122,0x1ea5c30),(0x180005d,0x17fcdb0),(0x1dff6d3,0x1dff3d0),
                            (0x1dfee00,0x1dfe600),(0x17c56a6,0x17c55a0)]:operation(addr,'jmp',hex(target))
        operation(0x18092cb,'mulss','xmm6, xmm7')
        operation(0x18092d4,'addss','xmm6, xmm0')
        operation(0x1808a1a,'mulss','xmm8, xmm10')
        operation(0x1808a1f,'addss','xmm6, xmm8')
        for addr,attr in [(0x192b489,124),(0x192b4b7,123),(0x192b4e6,122),(0x190a2dc,105),(0x190a34b,228),
                          (0x1806c90,201),(0x180432c,201),(0x180445d,201),(0x18035a7,201)]:
            operation(addr,'mov',f'edx, {hex(attr)}')
        for addr,attr in [(0x192b589,124),(0x192b5dd,123),(0x192b631,122),(0x190a3d3,105),(0x190a41f,228)]:
            operation(addr,'mov',f'r9d, {hex(attr)}')
        operation(0x192b411,'jne','0x192b671')
        operation(0x192b661,'addss','xmm6, xmm8')
        operation(0x192b666,'mulss','xmm6, xmm7')
        operation(0x192b66d,'mulss','xmm7, xmm1')
        operation(0x154d067,'jge','0x1568cc0')
        operation(0x1568cc0,'roundsd','xmm0, xmm0, 9')
        operation(0x192b6d0,'mov','edx, 1')
        operation(0xbdd6552,'cmovge','edx, ecx')
        operation(0x190a43e,'addss','xmm6, xmm7')
        operation(0x190a442,'mulss','xmm6, xmm8')
        operation(0x190a46e,'movss','dword ptr [rax + 0x3c], xmm9')
        operation(0x1806991,'mov','eax, dword ptr [rbx + 0x78]')
        operation(0x1803c49,'mov','dword ptr [rdi + 0x78], ebx')
        operation(0x1803e69,'movss','dword ptr [rdi + 0x44], xmm6')
        operation(0x1fb7015,'xorps','xmm0, xmm0')
        operation(0x68d130c,'or','ecx, ebp')
        for addr,slot in [(0x68d12d7,9),(0x68d12fc,59),(0x68d1334,32),(0x68d137d,4),(0x68d1394,4),(0x68d13b3,10)]:
            operation(addr,'mov',f'ecx, {hex(slot) if slot>9 else slot}')
        operation(0x68d130e,'jne','0x68d1372')
        operation(0x68d1374,'je','0x68d13a3')
        operation(0x68d13e0,'call','0x68d1070')
        operation(0x68d13fd,'call','0x68c4e80')
        operation(0x68d1408,'je','0x68d145a')
        operation(0x18ea6ed,'je','0x18ea6fc')
        operation(0x18f9143,'cmp','dword ptr [rax + 0x34], 2')
        operation(0x18f547d,'cmp','dword ptr [rcx + 0x34], 2')
        for addr in [0x1806ce1,0x17dcfed]:operation(addr,'movss','xmm0, dword ptr [rbx + 0x48]')
        for addr,field in [(0x1805761,89),(0x17dc24d,89),(0x1805aa1,88),(0x17dc70d,88),(0x18055b1,90)]:
            operation(addr,'movzx',f'eax, byte ptr [rbx + {hex(field)}]')
        operation(0x1803691,'mov','byte ptr [rdi + 0x59], bl')
        operation(0x1803ac1,'mov','byte ptr [rdi + 0x58], bl')
        operation(0x18066f5,'mulss','xmm0, xmm6')
        operation(0x18043ac,'mulss','xmm1, xmm8')
        operation(0x18043be,'jbe','0x18043cc')
        operation(0x18043c0,'movss','dword ptr [rbx + 0x48], xmm1')
        operation(0x1804470,'mov','byte ptr [rbx + 0x59], 0')
        # Enemy.hpBarWeakness, enemyPack.enableDynamicToughness / nmax (zero-based columns).
        for addr,col in [(0x3e4e834,14),(0x40133a4,20),(0x4013b64,21)]:
            operation(addr,'mov',f'r8d, {hex(col)}')
        for addr,callee in [(0x1ab7260,0x3e4e9f0),(0x3e4ea33,0x3e4e7a0),(0x1ab72b7,0x1ac0610),
                            (0x1ac0771,0x4013310),(0x1ac07c0,0x6280f10),(0x1ac07eb,0x4013ab0),
                            (0x6280fbb,0x6281b70),(0x628101b,0x4159810)]:
            operation(addr,'call',hex(callee))
        operation(0x6281c6c,'mov','edx, dword ptr [rbx + 0x18]')
        operation(0x6281c9e,'mov','eax, 1')
        for addr,col in [(0x41598a4,3),(0x4159954,4),(0x4159ab4,5)]: operation(addr,'mov',f'r8d, {col}')
        operation(0x4234ab6,'call','0x41598c0')
        operation(0x646b98a,'call','0x4159a20')
        operation(0x1ac2c60,'cmp','ebx, 0x6b')
        # ConsumePack：结合配置布局、可比较的同类开关和正/负分支注入，不能从资源名猜层数。
        for addr,op,args in [
            (0x3d82f36,'mov','edx, 0x88'),(0x19042f9,'call','0x3d82ef0'),(0x19042fe,'mov','dword ptr [r14 + 0x288], eax'),
            (0x1904314,'mov','dword ptr [r14 + 0x28c], eax'),(0x3d831e4,'mov','edx, 0x44'),
            (0x1904367,'call','0x3d83190'),(0x190436c,'mov','dword ptr [r14 + 0x298], eax'),
            (0x1901d32,'jmp','0x1900d40'),(0x1900e98,'mov','dword ptr [rdi + 0x2ec], r15d'),
            (0x3d82d56,'mov','edx, 0x80'),(0x1904325,'call','0x3d82d10'),(0x190432a,'mov','dword ptr [r14 + 0x29c], eax'),
            (0x1900f66,'mov','ebx, dword ptr [rbx + 0x12c]'),(0x1900f85,'call','0x1cde700'),(0x1900f8a,'mov','qword ptr [rdi + 0x2d8], rax'),
            (0x1901056,'jne','0x1901171'),(0x190105c,'mov','rbx, qword ptr [rdx + 0x208]'),(0x19010a3,'mov','rbx, qword ptr [rbx + 0x368]'),
            (0x1901137,'mov','ebx, dword ptr [rbx + 0x12c]'),(0x1901156,'call','0x1cde700'),(0x190115b,'mov','qword ptr [rdi + 0x2d8], rax'),
            (0x190119a,'mov','rcx, qword ptr [rdi + 0x2d8]'),(0x19012cb,'movzx','eax, byte ptr [rsi + 0x110]'),(0x19012d4,'jne','0x1901270'),
            (0x19012e2,'call','0x17c83a0'),(0x19012ff,'call','0x7fafc20'),(0x19014c7,'cmp','eax, dword ptr [rdi + 0x28c]'),(0x19014cd,'jle','0x19014db'),
            (0x1901344,'lea','rdx, [rdi + 0x298]'),(0x19013d8,'call','0x7faa160'),(0x1901405,'cmp','eax, dword ptr [rdi + 0x288]'),
            (0x190140b,'jl','0x1901380'),(0x1901492,'cmp','dword ptr [rdi + 0x28c], 0'),(0x190149b,'mov','eax, dword ptr [rdi + 0x288]'),
            (0x19014d5,'mov','dword ptr [rdi + 0x2ec], eax'),(0x1902d5b,'call','0x1901ea0'),(0x1902d65,'call','0x1902490'),
            (0x1904356,'mov','byte ptr [r14 + 0x2a4], al'),(0x1901fe3,'cmp','byte ptr [r14 + 0x2a4], r13b'),
            (0x1901fea,'je','0x1901f6d'),(0x1902560,'mov','eax, dword ptr [rdi + 0x2ec]'),(0x1902577,'jg','0x1902646'),
            (0x3d839e4,'mov','edx, 0x38'),(0x1904398,'mov','dword ptr [r14 + 0x280], eax'),(0x190257d,'lea','rcx, [rdi + 0x280]'),
            (0x3d83a54,'mov','edx, 0x4c'),(0x19043c4,'mov','dword ptr [r14 + 0x284], eax'),(0x1902646,'lea','rcx, [rdi + 0x284]'),
            (0x1902610,'call','0x1902f30'),(0x19026df,'call','0x1902f30')]:operation(addr,op,args)
        operation(0x1ac2c63,'je','0x1ac2d01')
        # 目标的同一布尔槽控制破架势增伤和削韧提前返回。状态写入、读取和目标适配器分开核验。
        for addr,op,args in [
            (0x68cad57,'mov','ecx, 0x35'),(0x68cad64,'call','0x3d60'),(0x68d5ee2,'mov','ecx, 0x35'),
            (0x68d5eea,'call','0x3d60'),(0x68d5ef8,'jne','0x68d649f'),(0x17dc497,'jmp','0x1828d70'),
            (0x1828db1,'mov','ecx, dword ptr [rbx + 0x70]'),(0x1828db4,'cmp','ecx, 1'),(0x1828dc1,'cmp','ecx, 2'),
            (0x1828dc4,'sete','al'),(0x182747e,'mov','dword ptr [rbx + 0x70], edi'),(0x1abdd5f,'call','0x1827410'),
            (0x1abf97c,'mov','eax, dword ptr [rbx + 0x70]'),(0x1ac2dda,'mov','edx, 1'),(0x1ac2c79,'mov','edx, 3'),
            (0x1abdc1f,'mov','edx, 0xdb'),(0x1abdb99,'mov','edx, 0xdc'),(0x1abdb57,'call','0x3e4ebf0'),
            (0x1abf662,'jmp','0x1abe850'),(0x1abeb90,'addss','xmm0, xmm6'),(0x1abec18,'mov','edx, 0xc9'),
            (0x1abeca8,'divss','xmm8, xmm0'),(0x1abed1a,'mulss','xmm10, xmm8'),(0x1abed28,'call','0x18042a0'),
            (0x1abed5d,'mov','edx, 2'),(0x1abed62,'mov','eax, 4'),(0x1abed6a,'cmovne','edx, eax'),
            (0x1abf630,'jb','0x1abf51e'),(0x1abf639,'xor','edx, edx'),(0x1abf648,'jmp','0x1abdc80'),
            (0x1abf391,'call','0x1ac3be0'),(0x1abf41e,'call','0x6519200'),(0x1abf4af,'mov','qword ptr [rsi + 0x28], rbx'),
            (0x1ac27d5,'mov','qword ptr [rbx + 0x28], rax'),(0x1ac289e,'mov','qword ptr [rbx + 0x28], rax'),
            (0x1abf0cf,'mov','edx, 0xd9'),(0x1abf0e5,'jbe','0x1abf309'),(0x1abf111,'call','0x6519200'),
            (0x1abf154,'setg','al'),(0x1abf1a9,'mov','edx, 0xda'),(0x1abf1fb,'mov','edx, 0xc9'),
            (0x1abf27f,'mulss','xmm6, xmm9'),(0x1abf28d,'mulss','xmm6, xmm8'),(0x1abf292,'addss','xmm6, xmm0'),
            (0x1abf299,'call','0x18042a0'),(0x1ac4936,'call','0x1ac3be0'),(0x1ac4942,'je','0x1ac4b95'),
            (0x1ac4b95,'call','0x1ac4f40'),(0x1ac4baa,'jmp','0x1ac5150'),(0x1ac50d4,'call','0x1828d70'),
            (0x1ab671c,'movss','dword ptr [rbx + 0x6c], xmm0'),(0x1ac49b9,'mulss','xmm1, dword ptr [rbx + 0x6c]'),
            (0x1ac49c1,'jae','0x1ac4a65'),(0x1ac4a1c,'mulss','xmm1, dword ptr [rbx + 0x6c]'),
            (0x1ac4a24,'jbe','0x1ac4a2b'),(0x1ac4a29,'jae','0x1ac4a32'),(0x1ac4a65,'mov','sil, 1'),
            (0x1ac4a97,'call','0x1ab1770'),(0x1ab17c1,'mov','byte ptr [rdi + 0x4d8], bl'),
            (0x1ac4b4d,'call','0x1ab18c0'),(0x1ac4b73,'call','0x1ab1850'),(0x17c7f51,'movzx','eax, byte ptr [rbx + 0x59]'),
            (0x2057de4,'call','0x1828d70'),(0x2057e09,'call','0x17c7f10'),(0x2057e10,'jne','0x2057e24'),
            (0x2057e17,'call','0x1adbf20'),(0x19ba753,'call','0x1adbf20'),(0x1adbf95,'mov','eax, dword ptr [rbx + 0x4dc]'),
            (0x1adbfea,'comiss','xmm1, xmm0'),(0x1adc032,'movzx','ecx, byte ptr [rbx + 0x4d8]'),
            (0x1adc075,'movzx','eax, byte ptr [rbx + 0x4d8]'),(0x19baf0c,'mov','edx, 1'),(0x19baf92,'mov','edx, 2'),
            (0x2f644bd,'jne','0x2f6476a'),(0x2f6474b,'call','0x546aad0'),(0x2f64821,'call','0x54696c0')]:
            operation(addr,op,args)
        operation(0x1ac1ac6,'call','0x18026f0')
        operation(0x6281025,'cmp','eax, 1')
        operation(0x1ac07cd,'je','0x1ac07e4')
        operation(0x1ac07e1,'xor','bl, 1')
        operation(0x1ac07dd,'mov','bl, 1')
        operation(0x17fe5c5,'mov','dword ptr [rsi + 0x68], ebx')
        operation(0x18035ef,'divss','xmm6, dword ptr [rip + 0xbce890d]')
        operation(0x1800050,'inc','dword ptr [rbx + 0x5c]')
        operation(0x17fcf13,'jg','0x17fceb0')
        operation(0x17fcf18,'jle','0x17fceb0')
        operation(0x18035d1,'subss','xmm0, dword ptr [rbx + 0x6c]')
        operation(0x18035f7,'addss','xmm0, xmm6')
        operation(0x1aa1116,'je','0x1aa1125')
        operation(0x1849568,'jae','0x18495bc')
        operation(0x17c4c35,'cmp','ebx, 0x1e')
        operation(0x17c4c38,'jge','0x17c4dfa')
        operation(0x17c4cb3,'je','0x17c4c35')
        # ConfigRingShootDataConfig: mode 0 uses integer total time / interval; the first shot counts.
        for addr,callee in [(0x17c53f0,0x3d5a290),(0x17c5402,0x3d5a410),(0x17c5412,0x3d5a3b0),
                            (0x17c542e,0x3d5a350),(0x17c55fb,0x3d5a2f0),(0x17c5eeb,0x3d5a180),
                            (0x17c5f34,0x3d5a3b0),(0x17c5f64,0x17c55a0)]:operation(addr,'call',hex(callee))
        operation(0x3d5a2d6,'xor','edx, edx')
        for addr,offset in [(0x3d5a3f6,4),(0x3d5a1c6,8),(0x3d5a336,12),(0x3d5a456,16),(0x3d5a396,20)]:
            operation(addr,'mov',f'edx, {offset if offset<10 else hex(offset)}')
        operation(0x17c53f7,'jne','0x17c5420')
        operation(0x17c541c,'idiv','ecx')
        operation(0x17c5433,'mov','dword ptr [rdi + 0xc4], eax')
        operation(0x17c5623,'inc','dword ptr [rbx + 0xc0]')
        operation(0x17c5efa,'jbe','0x17c5f16')
        operation(0x17c5f25,'subss','xmm6, dword ptr [rbx + 0xcc]')
        operation(0x17c5f40,'comiss','xmm6, xmm0')
        operation(0x17c5f43,'jb','0x17c5f69')
        operation(0x17c5f4b,'cmp','dword ptr [rbx + 0xc0], eax')
        operation(0x17c5f51,'jge','0x17c5f69')
        operation(0x17c5f56,'movss','dword ptr [rbx + 0xcc], xmm7')
        operation(0x17c641d,'setge','al')
        for address in [0xedea,0x1716912]:
            op=instructions(address,4)[0]
            check(op.mnemonic=='test' and op.op_str=='al, 1','round ties to even')
        return dict(firstSlot=start+1,outputs={k:hex(v) for k,v in mapping.items() if k.startswith('GetOutput')},fields=fields,
                    formulaFilter={k:hex(v) for k,v in formula_methods.items()},
                    damageTypes=damage_types,
                    leech=dict(entry='0x68d2810',configSlot=9,attribute=31,negative='read attribute',zero='off',positive='basis points',perHit='truncate(max(1, damage * rate))'),
                    formulaRandom=dict(unityRange=[0,10000],providerArguments=[0,10000],providerDistribution=None),
                    propertyRandom=dict(range=[0,10000],accept='sample <= formula * 10000',tagCondition=5),
                    targetElementTag=dict(condition=3,field='0x170',test='any live element contains requested tag'),
                    eventTargets=dict(selectors={str(i):hex(selectors[i]) for i in (0,1,2,3,8,15,16,19)},
                        sender='0x28',executorFallback='0x20',elementMask=1,remoteSkipsCritical=True,damageConfig='0x320'),
                    dotCombine=dict(lastingOverride=True,configComparison='0x18a3780',replace=3,merge=4,keepExisting=5,removalQueue='0x50'),
                    independentInstances=dict(mode=1,keySlot=62,limitSlot=52,evict='first matching entry',insert='0x189fb90'),
                    triggerLimit=dict(counter='0x258',unlimited='cap < 0',normal='count < cap',release='count >= positive cap before effects',free='0x110'),
                    timeTrigger=dict(handler='0x240',mode=0,param1=1,firstFlag='0xdd',period='param2 / 1000',
                        test='elapsed > (index + (firstFlag ? 0 : 1)) * period',limit='one attempt per update; actual frame unknown'),
                    damageDispatch=dict(primary='0xd38',secondary='0xd28 conditional',other='0xd48',additionalEvent=55,
                        target1='event +20',target3='global +208, id +3d4',target19='sender +10 +18 virtual +1c8, single'),
                    elementEvents=dict(constructor='0x790c920',dispatch='0x207def0',conditionModes=['all','any','none','not all'],
                        skillStart=5,skillStop=6,stopHandler='0x19d5e40',hit=2,critical=25,removal=12,
                        limits='stop path can skip player lookup; hit excludes types 5/11 and config slot 4; removal requires slots 60 and not 68'),
                    worldMode=dict(provider=hex(mapping['get_WorldModeProvider']),slot=3,state=3,divisor=10000,fallback=1,tableKey=None),
                    gameplay=gameplay,scope='Static fallback only; only the listed local matches are checked. Runtime overrides are unknown.')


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
            # Runtime tokens are not original method slots. Retain the rejected direct lookup only as a diagnostic.
            methods.append(dict(image=image, owner=owner, name=name, kind=kind, returns=result, params=params,
                token=hex(int(token)), directLookup=dict(versionIndex=MODULES[image][2]+index,
                rva=hex(address) if address else None, status=reason)))
    check(len(methods) == int(count) and manifest == (folder/'identity.tsv').read_bytes(), 'export changed')
    return dict(applicationVersion=version, absent=absent, methods=methods,
                directLookupOnly=dict(Counter(m['directLookup']['status'] for m in methods)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('client', type=Path)
    parser.add_argument('--export', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    report, tables = native(args.client)
    if args.export:
        report.update(read_export(args.export, tables))
        check(report['applicationVersion']==report['version'], 'runtime version mismatch')
        report['framework']=verify_framework(args.client,report['methods'],tables)
    if args.output:
        with args.output.open('x', encoding='utf-8') as f:
            json.dump(report, f, indent=2, ensure_ascii=False)
    print({k:v for k,v in report.items() if k != 'methods'})
