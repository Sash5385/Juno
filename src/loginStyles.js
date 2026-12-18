// Оформлення екрана входу майстра (тема «Скло»).
export const LOGIN_CSS = `
.lg-wrap{min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:calc(20px + env(safe-area-inset-top,0px)) 20px calc(20px + env(safe-area-inset-bottom,0px));position:relative;overflow:hidden;background:#161719;color:#e8e8ea;font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,system-ui,sans-serif}
.lg-bg{position:absolute;inset:0;pointer-events:none}.lg-bg i,.lg-bg b{position:absolute;display:block}
.lg-card{position:relative;z-index:1;width:100%;max-width:380px;border-radius:24px;overflow:hidden;background:linear-gradient(135deg,#2e3034,#26282c);border:1px solid rgba(255,255,255,.08);box-shadow:0 10px 34px rgba(0,0,0,.45)}
.lg-head{text-align:center;padding:32px 28px 18px}.lg-body{padding:6px 28px 28px}
.lg-logo{width:76px;height:76px;border-radius:50%;margin-bottom:10px;box-shadow:-3px 5px 14px rgba(0,0,0,.5)}
.lg-title{font-size:23px;font-weight:800;letter-spacing:-.3px}.lg-sub{font-size:13px;color:#8b8d93;margin-top:5px}
.lg-label{display:block;font-size:12px;color:#8b8d93;margin:0 0 6px}
.lg-field{margin-bottom:14px}
.lg-input{width:100%;box-sizing:border-box;background:#161719;border:1px solid rgba(255,255,255,.07);border-radius:12px;padding:12px 14px;color:#e8e8ea;font:inherit;font-size:15px;outline:none;transition:border-color .15s,box-shadow .15s}
.lg-input:focus{border-color:#ff5a3c;box-shadow:0 0 0 3px rgba(255,90,60,.18)}
.lg-forgot{text-align:right;margin:-4px 0 16px}.lg-forgot button{background:none;border:none;color:#8b8d93;font-size:12px;cursor:pointer;padding:0;text-decoration:underline}
.lg-error{font-size:12px;color:#ff7a5c;text-align:center;margin-bottom:14px;padding:8px;border-radius:8px;background:rgba(255,90,60,.1)}
.lg-info{font-size:12px;color:#4caf6b;text-align:center;margin-bottom:14px;padding:8px;border-radius:8px;background:rgba(76,175,107,.12)}
.lg-btn{width:100%;padding:13px;border-radius:14px;border:none;cursor:pointer;color:#fff;font:inherit;font-size:15px;font-weight:800;background:linear-gradient(135deg,#ff7a5c,#ff5a3c);box-shadow:0 8px 20px rgba(255,90,60,.3);transition:transform .15s,filter .15s}
.lg-btn:hover:not(:disabled){transform:translateY(-1px);filter:brightness(1.07)}.lg-btn:disabled{background:rgba(255,90,60,.3);box-shadow:none;cursor:default}
.lg-or{display:flex;align-items:center;gap:10px;margin:16px 0 12px;font-size:11px;color:#8b8d93}.lg-or:before,.lg-or:after{content:"";flex:1;height:1px;background:rgba(255,255,255,.1)}
.lg-google{width:100%;padding:11px;border-radius:12px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.06);color:#e8e8ea;font:inherit;font-size:14px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:10px}
.lg-switch{text-align:center;margin-top:16px;font-size:13px;color:#8b8d93}.lg-switch button{background:none;border:none;color:#ff5a3c;font:inherit;font-size:13px;font-weight:800;cursor:pointer;padding:0}
.lg-note{margin-top:12px;font-size:11.5px;color:#8b8d93;line-height:1.5;text-align:center}
.lg-install{width:100%;margin-top:12px;padding:10px;border-radius:12px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.08);color:#e8e8ea;font:inherit;font-size:13px;font-weight:700;cursor:pointer}
/* Тема «Скло» */
.lg-wrap .lg-bg i{border-radius:50%;filter:blur(55px)}
.lg-card{background:rgba(255,255,255,.08);backdrop-filter:blur(22px);-webkit-backdrop-filter:blur(22px);border:1px solid rgba(255,255,255,.2)}
.lg-input{background:rgba(0,0,0,.28)}
/* Кольорові шари за склом */
.lg-v1 .lg-bg i:nth-child(1){width:55vmin;height:55vmin;left:-8vmin;top:-6vmin;background:#ff5a3c;opacity:.85}
.lg-v1 .lg-bg i:nth-child(2){width:50vmin;height:50vmin;right:-8vmin;bottom:2vmin;background:#7a4dff;opacity:.85}
.lg-v1 .lg-bg i:nth-child(3){width:34vmin;height:34vmin;left:30vw;bottom:-10vmin;background:#14b8a6;opacity:.8}
/* Екран вибору ролі: розклад салону (демо) у тумані за склом */
.lg-pickscreen{align-items:flex-end;box-sizing:border-box}
.lg-sch{position:absolute;left:50%;top:0;width:min(520px,130vw);height:min(480px,58vh);height:min(480px,58dvh);transform:translateX(-50%);pointer-events:none;overflow:hidden}
.lg-sch img{position:absolute;left:50%;top:0;width:min(440px,112vw);height:min(420px,52dvh);margin-left:calc(min(440px,112vw) / -2);object-fit:cover;object-position:center top;transform:perspective(900px) rotateX(12deg) rotateZ(-3deg) scale(1.05)}
.lg-sch .s1{filter:blur(1.2px) saturate(1.1);-webkit-mask-image:radial-gradient(ellipse 62% 60% at 50% 45%,#000 25%,rgba(0,0,0,.4) 42%,transparent 62%);mask-image:radial-gradient(ellipse 62% 60% at 50% 45%,#000 25%,rgba(0,0,0,.4) 42%,transparent 62%)}
.lg-sch .s2{filter:blur(15px) saturate(1.3);opacity:.9;-webkit-mask-image:radial-gradient(ellipse 50% 50% at 50% 50%,#000 30%,transparent 100%);mask-image:radial-gradient(ellipse 50% 50% at 50% 50%,#000 30%,transparent 100%)}
.lg-sch .s3{filter:blur(34px) saturate(1.4);opacity:.85;-webkit-mask-image:radial-gradient(ellipse 50% 50% at 50% 50%,#000 25%,transparent 100%);mask-image:radial-gradient(ellipse 50% 50% at 50% 50%,#000 25%,transparent 100%)}
.lg-fog{position:absolute;inset:0;-webkit-mask-image:linear-gradient(#000 55%,transparent);mask-image:linear-gradient(#000 55%,transparent);background:linear-gradient(90deg,#161719 0,rgba(22,23,25,.75) 14%,rgba(22,23,25,0) 34%,rgba(22,23,25,0) 66%,rgba(22,23,25,.75) 86%,#161719 100%),linear-gradient(180deg,#161719 0,rgba(22,23,25,.6) 12%,rgba(22,23,25,0) 30%),radial-gradient(ellipse 78% 58% at 50% 35%,transparent 30%,rgba(22,23,25,.85) 100%)}
.lg-pick{position:relative;z-index:1;width:100%;max-width:380px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px}
.lg-ring{padding:4px;border-radius:50%;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.25);display:inline-flex}
.lg-pick .lg-logo{width:52px;height:52px;margin:0}
.lg-pick .lg-title{font-size:26px;text-shadow:0 2px 16px rgba(0,0,0,.5)}.lg-pick .lg-sub{color:#c4c6cc;margin:-4px 0 2px}
.lg-pick .lg-switch{margin-top:4px}
.lg-tile{display:flex;align-items:center;gap:12px;width:100%;padding:13px;border-radius:18px;text-align:left;color:#e8e8ea;font:inherit;cursor:pointer;background:rgba(255,255,255,.08);-webkit-backdrop-filter:blur(22px);backdrop-filter:blur(22px);border:1px solid rgba(255,255,255,.2);box-shadow:inset 0 1px 0 rgba(255,255,255,.22),0 10px 34px rgba(0,0,0,.35);transition:transform .15s,background .15s}
.lg-tile:hover{background:rgba(255,255,255,.12);transform:translateY(-1px)}.lg-tile:focus-visible{outline:2px solid #ff5a3c;outline-offset:2px}
.lg-tile-ic{width:44px;height:44px;border-radius:14px;display:grid;place-items:center;color:#fff;flex:none;box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 6px 14px rgba(0,0,0,.3)}
.lg-ic-a{background:linear-gradient(135deg,#ff7a5c,#ff5a3c)}.lg-ic-m{background:linear-gradient(135deg,#8b5cf6,#6d3dff)}
.lg-tile-tx{display:flex;flex-direction:column;gap:2px;min-width:0}.lg-tile-tx b{font-size:14px}.lg-tile-tx small{font-size:11px;color:#b6b8be}
.lg-tile-ar{margin-left:auto;color:#b6b8be;display:flex}
.lg-tile svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.lg-tile-ar svg{width:16px;height:16px}
.lg-back{position:relative;display:flex;width:fit-content;margin:14px auto -6px 14px;align-items:center;gap:4px;min-height:32px;padding:5px 12px 5px 9px;border-radius:999px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.22);color:#f1f2f4;font:inherit;font-size:13px;font-weight:600;cursor:pointer;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}.lg-back::before{content:"‹";font-size:17px;line-height:1;margin-top:-2px}.lg-back:hover{background:rgba(255,255,255,.2)}.lg-top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:14px 14px -6px}.lg-top .lg-back{margin:0}.lg-lang-fix{position:fixed;top:calc(12px + env(safe-area-inset-top,0px));right:12px;z-index:5}
`;
