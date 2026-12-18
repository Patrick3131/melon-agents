set -eu
if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo 'usage: bash analyze.sh EXPORT.jsonl [LITERAL_PHRASE]' >&2
  exit 2
fi
phrase=""
if [ "$#" -eq 2 ]; then phrase="$2"; fi
jq -cs --arg phrase "$phrase" '
def copy: .fields | to_entries | map(select(.key | test("^(card [0-9]+ )?(headline|body|description|carousel)$")) | select(.value != "") ) | sort_by(.key);
def summarize:
  . as $rows | .[0] as $first |
  map(select(.copy | length > 0)) as $known |
  {platform:$first.platform,owner:$first.owner,name:$first.name,source:$first.source,
   ads:length, known:($known|length), missing:(length-($known|length)),
   overlap:(map(select(.queries|length>1))|length)}
  + (if $phrase=="" then {} else
      ($phrase|ascii_downcase) as $needle |
      ($known | map(select([.copy[].value | ascii_downcase | contains($needle)] | any))) as $hits |
      {matches:($hits|length),share:(if ($known|length)>0 then ($hits|length)/($known|length) else null end),
       examples:($hits[:3]|map({id,url,date}))}
     end);
if any(.[]; .type!="coverage" and .type!="ad") then error("Unexpected row") else . end |
(map(select(.type=="coverage")) | sort_by(.date)) as $periods |
if (($periods | length)<1 or ($periods | length)>2 or ($periods|unique_by(.run)|length)!=($periods|length)) then error("Expected one or two runs") else . end |
(map(select(.type=="ad") |
  if (.id and .platform and .run and .fields and (.queries|length>0)) then . else error("Invalid ad") end |
  . + {copy:copy, source:(if any(.queries[];contains(":page:")) then "page" else "keyword" end)} )
  | unique_by([.run,.platform,.id])) as $ads |
if any($ads[]; .run!=$periods[0].run and .run!=$periods[1].run) then error("Unknown run") else . end |
($periods | map(. as $p |
  ($ads|map(select(.run==$p.run))) as $rows |
  if ($rows|length)!=$p.uniqueAds then error("Incomplete export") else . end |
  {run,date,country,uniqueAds,keywordSightings,
   gaps:[.coverage[]|select(.status!="complete")|{watch,status,issue}],
   unattributed:([$rows[]|select(.owner=="")]|length),
   groups:([$rows[]|select(.owner!="")]|group_by([.platform,.owner,.source])|map(summarize))}
)) as $summary |
{phrase:$phrase, periods:$summary} +
(if ($periods|length)==2 then
  ($periods|map([.coverage[].watch]|sort)) as $selectors |
  ($periods|map([.coverage[]|[.watch,.status,.issue]]|sort)) as $coverage |
  ($ads|group_by([.platform,.id])) as $pairs |
  ([$pairs[]|select(length==2 and .[0].owner==.[1].owner and .[0].owner!="" ) |
    . as $pair | select(any($pair[0].copy[]; . as $old | any($pair[1].copy[]; .key==$old.key and .value!=$old.value)))]) as $edits |
  {marketChanged:($periods[0].country!=$periods[1].country),selectorsChanged:($selectors[0]!=$selectors[1]),
   coverageChanged:($coverage[0]!=$coverage[1]),
   additionalSightings:([$pairs[]|select(length==1 and .[0].run==$periods[1].run)]|length),
   matchedCopyEdits:($edits|length),editExamples:[$edits[:3][]|.[0]|{platform,id,url}]}
else {} end)
' "$1"
