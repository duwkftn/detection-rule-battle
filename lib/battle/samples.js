// 표본 룰 묶음 (데모의 가상 참가자·테스트용). 잘 만든 것, 오탐이 많은 것, 일부만 잡는 것.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RuleSamples = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const EXEMPT = 'not src_ip startswith "10.10.0." and not src_ip startswith "192.168.50."';
  const R = {
    wafMulti: `title: WAF 분산 임계치 초과 (다수 출발지)\nsource: waf\nwhere: ${EXEMPT}\nthreshold: sum pps >= 5000 and distinct src_ip >= 5 by dst_ip,dst_port within 10s\nlevel: high`,
    wafSingleErr: `title: WAF 단일 출발지 오류 반복\nsource: waf\nwhere: ${EXEMPT}\nwhere: status >= 400\nthreshold: sum pps >= 3000 and count >= 2 by dst_ip,dst_port,src_ip within 10s\nlevel: high`,
    wafNaive: `title: WAF 경보 전부\nsource: waf\nwhere: action in ["Block", "Alert"]`,
    flood: `title: 웹 GET Flood (다수 출발지 5xx)\nsource: web\nwhere: status >= 500\nthreshold: count >= 3 and distinct src_ip >= 3 by dst_ip within 10s\nlevel: high`,
    adminBrute: `title: 관리자 로그인 실패 반복\nsource: web\nwhere: uri startswith "/admin/login" and status in [401, 403]\nthreshold: count >= 3 by src_ip within 60s`,
    sshBrute: `title: SSH 로그인 실패 반복\nsource: auth\nwhere: result = "failure"\nthreshold: count >= 3 by src_ip within 120s`,
    sqli: `title: SQL 인젝션 구문\nsource: web\nwhere: uri contains_any ["union select", "' or '", " or 1=1"]\nlevel: high`,
    idsHigh: `title: IDS 우선순위 1·2\nsource: ids\nwhere: priority <= 2`,
    idsAll: `title: IDS 경보 전부\nsource: ids\nwhere: priority >= 1`,
    scan: `title: 외부 출발지 포트 스캔 (사내 점검 제외)\nsource: fw\nwhere: not src_ip startswith "10."\nthreshold: distinct dst_port >= 3 by src_ip within 30s`,
    scanNaive: `title: 방화벽 차단 전부\nsource: fw\nwhere: action = "deny"`,
    sudo: `title: 민감 파일 열람 sudo\nsource: auth\nwhere: cmdline contains_any ["/etc/shadow", "/etc/passwd"]\nlevel: high`,
    exfil: `title: 대량 내보내기\nsource: web\nwhere: uri contains "export" and bytes >= 100000`,
    revshell: `title: 내부→외부 비표준 포트\nsource: fw\nwhere: dir = "out" and dst_port in [4444, 1337, 9001]\nlevel: high`
  };
  const SETS = {
    best: ['wafMulti', 'wafSingleErr', 'flood', 'adminBrute', 'sshBrute', 'sqli', 'idsHigh', 'scan', 'sudo', 'exfil', 'revshell'],
    good: ['wafMulti', 'flood', 'adminBrute', 'sshBrute', 'sqli', 'scan', 'revshell'],
    noisy: ['wafNaive', 'idsAll', 'scanNaive', 'sqli'],
    partial: ['adminBrute', 'sqli', 'sshBrute'],
    web: ['flood', 'adminBrute', 'sqli', 'exfil']
  };
  const text = (name) => SETS[name].map((k) => R[k]).join('\n---\n');
  return { R, SETS, text };
});
