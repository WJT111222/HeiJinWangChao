import re, json, hashlib, pathlib
import argparse

parser = argparse.ArgumentParser(
    description="根据固定 Meowssiah 原件重建文学资源与逐项清单"
)
parser.add_argument("original", type=pathlib.Path)
raw = parser.parse_args().original.read_bytes()
if (
    hashlib.sha256(raw).hexdigest()
    != "1158d862e2dfbfd0a045ff48f1187fa70ac5f8eb4f9d1bc203a661984bcc4f42"
):
    raise SystemExit("原件 SHA-256 不匹配")
d = json.loads(raw)
s = d["extensions"]["SPreset"]
order = d["prompt_order"][1]["order"]
rows = {r["identifier"]: r["enabled"] for r in order}
slots = "worldInfoBefore personaDescription charDescription charPersonality scenario worldInfoAfter dialogueExamples chatHistory".split()
output_ids = {
    "f65144f0-d39e-43e6-84e7-5c1d78a1a23d",
    "3867af9e-9bad-4fdf-9ef8-83ca07d8c68e",
    "046af93d-0c63-4561-b0b2-052cd265fecd",
    "cb34b310-4802-4f79-8456-85e70aa55721",
}
prompts = []
menu = []
audit = []
for p in d["prompts"]:
    i = p["identifier"]
    n = p["name"]
    raw = p.get("content", "")
    t = raw
    reason = "保留原版条目"
    keep = i in rows and i not in output_ids
    m = re.match(r"^<<<\|catgodml\|(menu|radio):([^:]+):(.+?)>>>\s*", raw)
    if i in slots:
        keep = True
        t = ""
        reason = "王朝材料槽或正式历史"
    elif i in output_ids:
        reason = "王朝正文和行动选项协议接管"
    elif i not in rows:
        reason = "原件未排入正文顺序表，保留于原件资源"
    elif m:
        t = t[m.end() :]
        reason = "保留原版正文，菜单指令由宿主读取"
        menu.append(dict(id=i, kind=m[1], group=m[2], label=m[3], name=n))
    if keep:
        t = re.sub(r"<<<\|\s*catgodml\s*\|[^>]*>>>", "", t, flags=re.I)
        t = t.strip()
        prompts.append(
            {
                k: v
                for k, v in p.items()
                if k
                in (
                    "identifier",
                    "role",
                    "marker",
                    "injection_depth",
                    "injection_order",
                    "injection_position",
                    "name",
                )
            }
            | {"content": t}
        )
    audit.append(
        [
            i,
            n,
            str(rows.get(i, "未排入 100001")),
            reason,
            hashlib.sha256(raw.encode()).hexdigest()[:16],
        ]
    )
prompts.append(
    {
        "identifier": "catgod-author",
        "role": "system",
        "content": "小猫之神 SoliUmbra · 神域剧场。依照以下启用的文学条目写作；人物、玩家行动与本回合输出格式以游戏资料为依据。",
    }
)
idx = {p["identifier"] for p in prompts}
menu.sort(
    key=lambda item: next(
        i for i, row in enumerate(order) if row["identifier"] == item["id"]
    )
)
reg = d["extensions"]["regex_scripts"]
assert reg == s["RegexBinding"]["regexes"], "两份正则绑定已分叉，需重新审查"
# Keep every authored rule in the adapted resource. The existing host applies
# prompt-only rules 0 and 5 to derived assistant history; rule 7 belongs to the
# original summary channel and remains available in the unmodified source.
rules = [dict(rule, disabled=i == 7 or rule["disabled"]) for i, rule in enumerate(reg)]
prompts.append({"identifier": "catgod-direction", "role": "user", "content": ""})
res = {
    k: d[k] for k in ("temperature", "top_p", "presence_penalty", "frequency_penalty")
} | {
    "prompts": prompts,
    "prompt_order": [
        {
            "character_id": 100001,
            "order": [{"identifier": "catgod-author", "enabled": True}]
            + [r for r in order if r["identifier"] in idx]
            + [{"identifier": "catgod-direction", "enabled": True}],
        }
    ],
    "extensions": {
        **d["extensions"],
        "regex_scripts": rules,
        "tavern_helper": {
            **d["extensions"]["tavern_helper"],
            "scripts": [dict(script, enabled=False) for script in d["extensions"]["tavern_helper"]["scripts"]],
        },
    },
}


def write(p, v):
    pathlib.Path(p).write_text(json.dumps(v, ensure_ascii=False, indent=2) + "\n")


write("src/presets/meowssiah219/literature.json", res)
write("src/presets/meowssiah219/menu.json", menu)
pathlib.Path("experiments/meowssiah219/originalOutput.mjs").write_text(
    "// SPDX-License-Identifier: GPL-3.0-only\n"
    "// Extracted unchanged from Meowssiah-2.1.9-3.json OutputPreprocessing.script.\n"
    "export const originalOutputPreprocessing = "
    + s["OutputPreprocessing"]["script"].strip().rstrip(";")
    + ";\n"
)
pathlib.Path("experiments/meowssiah219/originalRequest.mjs").write_text(
    "// SPDX-License-Identifier: GPL-3.0-only\n"
    "// Extracted unchanged from Meowssiah-2.1.9-3.json FinalRequestProcessing.script.\n"
    "/* eslint-disable no-undef, @typescript-eslint/no-unused-vars, no-useless-assignment */\n"
    "const window = { localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },\n"
    "  dispatchEvent: () => {}, CustomEvent: class {} };\n"
    "window.top = window;\n"
    "let hostContext = {};\n"
    "window.SillyTavern = { getContext: () => hostContext };\n"
    "export async function processOriginalRequest(request, context = {}) {\n"
    "  const run = async cache => {\n"
    "    hostContext = { chat: [], ...context, chatMetadata: cache,\n"
    "      getCurrentChatId: () => context.chatId ?? 'meowssiah-219',\n"
    "      saveMetadataDebounced: () => {} };\n"
    "    const output = await originalFinalRequestProcessing({ request: structuredClone(request) });\n"
    "    return { request: output, cache: hostContext.chatMetadata };\n"
    "  };\n"
    "  try { return await run(context.chatMetadata ?? {}); }\n"
    "  catch (error) {\n"
    "    if (!context.chatMetadata || !Object.keys(context.chatMetadata).length) throw error;\n"
    "    return run({});\n"
    "  }\n"
    "}\n"
    "const originalFinalRequestProcessing = "
    + s["FinalRequestProcessing"]["script"].strip().rstrip(";")
    + ";\n"
)
pathlib.Path("docs/tavernhelper-compat/meowssiah219/AUTHOR.txt").write_text(
    "\n".join(
        line.rstrip()
        for line in next(
            p["content"] for p in d["prompts"] if p["identifier"] == "main"
        ).splitlines()
    )
    + "\n"
)
doc = [
    "# 原件条目映射",
    "",
    "Meowssiah-2.1.9-3.json · SHA-256 1158d862e2dfbfd0a045ff48f1187fa70ac5f8eb4f9d1bc203a661984bcc4f42。100001 表含 54 条；原件其余两条未排入该顺序表。下列摘要按 UTF-8 原文计算。",
    "",
    "| 标识 | 名称 | 出厂启用 | 处理 | SHA-256 前 16 位 |",
    "|---|---|---|---|---|",
]
for row in audit:
    doc += ["| " + " | ".join(x.replace("|", "／") for x in row) + " |"]
doc += [
    "",
    "## 正则及两份绑定清单",
    "",
    "| 名称 | 主表 ID | SPreset 绑定 ID | 用途 |",
    "|---|---|---|---|",
]
for i, (r, b) in enumerate(zip(reg, s["RegexBinding"]["regexes"], strict=True)):
    doc += [
        "| "
        + " | ".join(
            [
                r["scriptName"],
                r["id"],
                b["id"],
                (
                    "历史消息副本过滤，仅运行一次"
                    if i in (0, 5)
                    else (
                        "王朝已有正式记忆，不执行酒馆小总结替换"
                        if i == 7
                        else "展示用 HTML 由安全的原文／正文界面替代"
                    )
                ),
            ]
        )
        + " |"
    ]
pathlib.Path("docs/tavernhelper-compat/meowssiah219/inventory.md").write_text(
    "\n".join(doc) + "\n"
)

# Hash the shipped edition, including static regexes and local processing semantics.
root = pathlib.Path("experiments/meowssiah219")
source_list = root / "SOURCES.json"
manifest = json.loads(source_list.read_text())
manifest["localFiles"] = {
    filename: hashlib.sha256((root / filename).read_bytes()).hexdigest()
    for filename in manifest["localFiles"]
}
write(source_list, manifest)
edition = hashlib.sha256("".join(manifest["localFiles"].values()).encode()).hexdigest()
definition = pathlib.Path("src/presets/meowssiah219/definition.ts")
definition.write_text(
    re.sub(
        r"(?:3\.0-Preview-01\.301|2\.1\.9-3)-[a-f0-9]{64}",
        "2.1.9-3-" + edition,
        definition.read_text(), count=1,
    )
)
