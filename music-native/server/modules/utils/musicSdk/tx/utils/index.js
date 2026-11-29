"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.signRequest = void 0;
const request_1 = require("../../../request");
const crypto_1 = require("./crypto");
const signRequest = async (data) => {
    // console.log(data)
    const sign = await (0, crypto_1.zzcSign)(JSON.stringify(data));
    // console.log('sign', sign)
    return (0, request_1.httpFetch)(`https://u.y.qq.com/cgi-bin/musics.fcg?sign=${sign}`, {
        method: 'post',
        headers: {
            'User-Agent': 'QQMusic 14090508(android 12)',
        },
        body: data,
    }).promise;
};
exports.signRequest = signRequest;
