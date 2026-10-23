exec(open(__file__.replace('extend.py','discover.py')).read().split('queries=')[0])
rows=json.loads((ROOT/'candidates.json').read_text())
for label,params in [('violine0',{'Composer':'BachJS','Instrument':'Violine'}),('violine10',{'Composer':'BachJS','Instrument':'Violine','startat':10}),('violine20',{'Composer':'BachJS','Instrument':'Violine','startat':20}),('canons',{'Composer':'BachJS','searchingfor':'1087'}),('vivaldi',{'Composer':'VivaldiA'}),('handel',{'Composer':'HandelGF','searchingfor':'violin'})]:
 u=BASE+'cgibin/make-table.cgi?'+urllib.parse.urlencode(params);b=fetch(u);(ROOT/'evidence'/f'listing-{label}.html').write_bytes(b)
 for block in re.findall(r'<table class="table-bordered result-table">(.*?)</table>',b.decode(),re.S):
  cells=[html.unescape(re.sub('<[^>]+>','',x)).strip() for x in re.findall(r'<td[^>]*>(.*?)</td>',block,re.S)]
  mids=re.findall(r'href="([^"]+\.mid)"',block);info=re.search(r'href="(piece-info.cgi\?id=\d+)"',block)
  if mids and info: rows.append(dict(composer=params['Composer'],title=cells[0],catalogue=cells[2],collection=cells[3],instrumentation_source=cells[4],license=cells[9],source_url=BASE+'cgibin/'+info[1],midi_url=mids[0],listing_url=u))
rows=list({r['midi_url']:r for r in rows}.values());(ROOT/'candidates.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2));print(len(rows))
print('\n'.join(str((r['title'],r['instrumentation_source'])) for r in rows[44:]))
