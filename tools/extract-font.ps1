# Pull one font out of a font collection (.ttc) into a standalone .ttf,
# e.g. SimSun out of C:\Windows\Fonts\simsun.ttc, so a browser (or iPhone) can load it.
#
#   powershell -ExecutionPolicy Bypass -File tools\extract-font.ps1 -Source C:\Windows\Fonts\simsun.ttc -Index 0 -Out SimSun.ttf
#   powershell -ExecutionPolicy Bypass -File tools\extract-font.ps1 -Source C:\Windows\Fonts\simsun.ttc -List
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [int]$Index = 0,
  [string]$Out,
  [switch]$List
)
$ErrorActionPreference = 'Stop'
$b = [System.IO.File]::ReadAllBytes((Resolve-Path $Source))

function U32([byte[]]$a, [int]$o) { [uint32](([uint32]$a[$o] -shl 24) -bor ([uint32]$a[$o+1] -shl 16) -bor ([uint32]$a[$o+2] -shl 8) -bor $a[$o+3]) }
function U16([byte[]]$a, [int]$o) { [int](($a[$o] -shl 8) -bor $a[$o+1]) }
function Put32([byte[]]$a, [int]$o, [uint32]$v) { $a[$o] = [byte](($v -shr 24) -band 255); $a[$o+1] = [byte](($v -shr 16) -band 255); $a[$o+2] = [byte](($v -shr 8) -band 255); $a[$o+3] = [byte]($v -band 255) }
function Tag([byte[]]$a, [int]$o) { [System.Text.Encoding]::ASCII.GetString($a, $o, 4) }

if ((Tag $b 0) -ne 'ttcf') { throw "$Source is not a font collection (.ttc)" }
$count = [int](U32 $b 8)
$offsets = 0..($count - 1) | ForEach-Object { [int](U32 $b (12 + 4 * $_)) }

# Full font name (name ID 4, Windows/Unicode English) of the font starting at $fo.
function FontName([int]$fo) {
  $n = U16 $b ($fo + 4)
  for ($i = 0; $i -lt $n; $i++) {
    $r = $fo + 12 + 16 * $i
    if ((Tag $b $r) -ne 'name') { continue }
    $t = [int](U32 $b ($r + 8))
    $cnt = U16 $b ($t + 2); $strings = $t + (U16 $b ($t + 4))
    for ($j = 0; $j -lt $cnt; $j++) {
      $e = $t + 6 + 12 * $j
      if ((U16 $b $e) -eq 3 -and (U16 $b ($e + 6)) -eq 4) {
        return [System.Text.Encoding]::BigEndianUnicode.GetString($b, $strings + (U16 $b ($e + 10)), (U16 $b ($e + 8)))
      }
    }
  }
  '(unnamed)'
}

if ($List) {
  for ($k = 0; $k -lt $count; $k++) { "{0}: {1}" -f $k, (FontName $offsets[$k]) }
  return
}
if ($Index -lt 0 -or $Index -ge $count) { throw "Index must be 0..$($count - 1)" }
if (-not $Out) { throw 'Give -Out <file.ttf>' }

$fo = $offsets[$Index]
$n = U16 $b ($fo + 4)
$tables = for ($i = 0; $i -lt $n; $i++) {
  $r = $fo + 12 + 16 * $i
  [pscustomobject]@{ Rec = $r; Tag = (Tag $b $r); Off = [int](U32 $b ($r + 8)); Len = [int](U32 $b ($r + 12)) }
}

# New layout: header + table records, then each table padded to 4 bytes.
$pos = 12 + 16 * $n
$size = $pos
foreach ($t in $tables) { $size += ($t.Len + 3) -band -4 }
$o = New-Object byte[] $size
[Array]::Copy($b, $fo, $o, 0, 12)
$i = 0
foreach ($t in $tables) {
  $rec = 12 + 16 * $i
  [Array]::Copy($b, $t.Rec, $o, $rec, 16)
  Put32 $o ($rec + 8) ([uint32]$pos)
  [Array]::Copy($b, $t.Off, $o, $pos, $t.Len)
  if ($t.Tag -eq 'head') { $headAt = $pos }
  $pos += ($t.Len + 3) -band -4
  $i++
}

# Fix head.checkSumAdjustment for the new file.
if ($headAt) {
  Put32 $o ($headAt + 8) 0
  Add-Type -TypeDefinition 'public static class FontSum { public static uint Sum(byte[] a) { uint s = 0; for (int i = 0; i + 3 < a.Length; i += 4) s += (uint)((a[i] << 24) | (a[i+1] << 16) | (a[i+2] << 8) | a[i+3]); return s; } }'
  [uint64]$sum = [FontSum]::Sum($o)
  Put32 $o ($headAt + 8) ([uint32]((0xB1B0AFBA - $sum + 0x100000000) % 0x100000000))
}

$dest = [System.IO.Path]::GetFullPath($Out)
[System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($dest)) | Out-Null
[System.IO.File]::WriteAllBytes($dest, $o)
"Wrote {0} ({1:N1} MB): {2}" -f $dest, ($o.Length / 1MB), (FontName $fo)
