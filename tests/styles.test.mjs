import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildStyles} from '../scripts/build-styles.mjs';

test('the application uses packaged static CSS and never loads the browser utility compiler',async()=>{
    const html=await readFile(new URL('../adk-app.html',import.meta.url),'utf8');
    assert.match(html,/<link[^>]+id="adk-offline-tailwind"[^>]+href="\.\/adk-assets\/tailwind\.css"/);
    assert.doesNotMatch(html,/<script[^>]+src="[^"]*tailwind\.js"/);
    assert.ok(html.indexOf('id="adk-offline-tailwind"')>html.lastIndexOf('</style>',html.indexOf('</head>')),'Utilities must retain their original precedence over base rules');
    const list=JSON.parse((await readFile(new URL('../adk-assets/resource-list.js',import.meta.url),'utf8')).replace(/^window\.ADKOfflineResources=/,'').replace(/;\s*$/,''));
    assert.ok(list.files.some(file=>file.name==='adk-assets/tailwind.css'&&file.sha256));
    assert.ok(!list.files.some(file=>file.name==='adk-assets/tailwind.js'));
});

test('an offline rebuild preserves styles for responsive layouts, preference choices and runtime templates',async()=>{
    const file=new URL('../adk-assets/tailwind.css',import.meta.url),before=await readFile(file,'utf8');
    await buildStyles();const after=await readFile(file,'utf8');assert.equal(after,before);
    for(const selector of ['.hidden','.flex','.text-4xl','.font-light','.font-bold','.text-red-400','.bg-blue-600\\/80','.sm\\:text-6xl','.max-h-\\[50vh\\]','.animate-\\[spin_10s_linear_infinite\\]'])assert.ok(after.includes(selector),'Missing utility: '+selector);
});
